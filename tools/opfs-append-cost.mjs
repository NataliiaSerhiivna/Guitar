// Таблиці docs/research/recording.md: скільки коштує дописування частини запису в OPFS і чи накопичується черга
// частин на довгому записі (M12, знахідка з M5, ADR-0028). Адаптер на кожну частину відкриває
// `createWritable({ keepExistingData: true })`, тобто Chrome копіює весь файл у тимчасовий і підміняє його на
// `close()`: ціна частини росте з розміром файлу.
//
// Запуск: `node tools/opfs-append-cost.mjs [хвилин=10] [кбіт/с]`.
// Піднімає dev-сервер Vite і справжній Chrome (Playwright, `channel: 'chrome'`, headless, фейковий мікрофон).
// 0. Бітрейт (якщо не задано): 5 с запису адаптером застосунку `src/adapters/audio/media-recorder.js`
//    (`audioBitsPerSecond` адаптер не задає — це типовий бітрейт MediaRecorder у Chrome).
// 1. Ціна дописування: хвилини × 60 частин підряд, з `await`, адаптером OPFS застосунку. Метрика — час одного
//    `append` (p50 / p95 / max) на першій, середній і останній хвилині. З p95 кожної хвилини — лінійна залежність
//    від розміру файлу і межа: за якого розміру (і скількох хвилин) p95 сягає 1 с між частинами. Межа поза
//    виміряним — екстраполяція, і так і друкується.
// 2. Черга в реальному часі: сервіс Record (src/app/record.js) на справжніх IndexedDB і OPFS, частини надходять
//    раз на секунду (як `timeslice` MediaRecorder) протягом 60 с. Файл перед стартом заповнено до розміру
//    на початку останньої хвилини запису. Друкується найбільша черга частин (надійшли, але ще не у файлі,
//    разом із щойно надісланою) і час від надходження частини до її запису у файл.
//    При закритті вкладки губиться: ще не віддана MediaRecorder частина (≤ 1 с) + частини в черзі.
// Частини — випадкові або нульові байти потрібного розміру: OPFS їх не розбирає, важить лише розмір.
// Тимчасові папка OPFS і БД після виміру видаляються.
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const minutes = Number(process.argv[2] ?? 10);
const chunks = Math.round(minutes * 60);
/** Скільки секунд реального часу триває фаза 2. */
const REALTIME_S = 60;

/** @param {number[]} xs @param {number} q */
const quantile = (xs, q) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))];
/** @param {number} x @param {number} [digits] */
const num = (x, digits = 1) => x.toFixed(digits).replace('.', ',');
/** @param {number} bytes */
const mb = (bytes) => num(bytes / 1e6);

/**
 * Найменші квадрати y = a + b·x.
 * @param {number[]} xs @param {number[]} ys
 */
function linearFit(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  const sxy = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  const b = sxy / sxx;
  return { a: my - b * mx, b };
}

// Без HMR: зміна файлів проєкту посеред довгого виміру інакше перезавантажила б сторінку.
const server = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0];
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
try {
  const page = await browser.newPage();
  await page.goto(url);

  // ---- 0. Бітрейт ----
  const measured = await page.evaluate(async () => {
    const { createMediaRecorder } = await import('/src/adapters/audio/media-recorder.js');
    let bytes = 0;
    const session = await createMediaRecorder().start((chunk) => void (bytes += chunk.size));
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, 5000));
    await session.stop();
    return (bytes * 8) / (performance.now() - t0); // кбіт/с
  });
  const kbps = process.argv[3] ? Number(process.argv[3]) : Math.ceil(measured);
  const chunkBytes = Math.round((kbps * 1000) / 8);
  const bytesPerMinute = 60 * chunkBytes;

  // ---- 1. Ціна дописування ----
  const result = await page.evaluate(
    async ({ chunks, chunkBytes }) => {
      const { openOpfsFileStore, deleteOpfsFolder } = await import('/src/adapters/opfs/opfs-file-store.js');
      const folder = 'append-cost-bench';
      await deleteOpfsFolder(folder);
      const store = await openOpfsFileStore(folder);
      const chunk = new Uint8Array(chunkBytes);
      /** @type {number[]} */
      const times = [];
      for (let i = 0; i < chunks; i += 1) {
        crypto.getRandomValues(chunk.subarray(0, Math.min(chunk.length, 65536)));
        const t0 = performance.now();
        await store.writer.append('bench.webm', chunk);
        times.push(performance.now() - t0);
      }
      const size = (await store.reader.read('bench.webm'))?.size ?? 0;
      await deleteOpfsFolder(folder);
      return { times, size, userAgent: navigator.userAgent };
    },
    { chunks, chunkBytes },
  );

  // ---- 2. Черга в реальному часі через Record ----
  const prefillBytes = Math.max(0, chunks - REALTIME_S) * chunkBytes;
  const live = await page.evaluate(
    async ({ chunkBytes, prefillBytes, seconds }) => {
      const { openOpfsFileStore, deleteOpfsFolder } = await import('/src/adapters/opfs/opfs-file-store.js');
      const { openRecordStores, deleteRecordStores } = await import('/src/adapters/indexeddb/indexeddb-stores.js');
      const { createMemoryLocks } = await import('/src/adapters/memory/memory-locks.js');
      const { createRecord } = await import('/src/app/record.js');
      const folder = 'append-cost-bench-live';
      const dbName = 'append-cost-bench-live';
      await deleteOpfsFolder(folder);
      await deleteRecordStores(dbName);
      const files = await openOpfsFileStore(folder);
      const { stores, close } = await openRecordStores(dbName);
      if (prefillBytes) await files.writer.write('bench.webm', new Uint8Array(prefillBytes));

      let emitted = 0;
      let saved = 0;
      /** @type {number[]} */
      const queue = [];
      /** @type {number[]} */
      const latency = [];
      /** @type {Map<Blob, number>} */
      const emittedAt = new Map();
      // Лічильник збережених частин: append адаптера OPFS виконано — частина у файлі.
      const countingFiles = {
        reader: files.reader,
        writer: {
          ...files.writer,
          /** @param {string} name @param {Blob} chunk */
          async append(name, chunk) {
            await files.writer.append(name, chunk);
            saved += 1;
            const at = emittedAt.get(chunk);
            if (at !== undefined) latency.push(performance.now() - at);
          },
        },
      };
      // Фейковий Recorder: частина раз на секунду, як MediaRecorder з timeslice 1 с.
      const recorder = {
        /** @param {(chunk: Blob) => void} onChunk */
        async start(onChunk) {
          const timer = setInterval(() => {
            const chunk = new Blob([new Uint8Array(chunkBytes)]);
            emitted += 1;
            emittedAt.set(chunk, performance.now());
            queue.push(emitted - saved);
            onChunk(chunk);
          }, 1000);
          return { stop: async () => clearInterval(timer) };
        },
      };
      const record = createRecord({
        recordings: stores.recordings,
        files: countingFiles,
        recorder,
        locks: createMemoryLocks(),
        clock: { now: () => Date.now() },
        ids: { newId: () => 'bench' },
        calendar: { dayOf: () => '' },
      });
      await record.start('bench-song');
      await new Promise((r) => setTimeout(r, seconds * 1000 + 200));
      await record.stop();
      close();
      await deleteRecordStores(dbName);
      await deleteOpfsFolder(folder);
      return { queue, latency, emitted, saved };
    },
    { chunkBytes, prefillBytes, seconds: REALTIME_S },
  );

  // ---- Друк ----
  const chrome = result.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? '?';
  console.log(`Chrome ${chrome}. MediaRecorder (фейковий мікрофон, 5 с): ${num(measured)} кбіт/с; для виміру — ${kbps} кбіт/с (${chunkBytes} Б на частину, ${mb(bytesPerMinute)} МБ на хвилину).`);
  console.log('');
  console.log(`1. Ціна дописування: ${minutes} хв, ${chunks} частин підряд, файл ${mb(result.size)} МБ`);
  console.log('');
  console.log('| Відрізок | Частини | Розмір файлу, МБ | append p50 / p95 / max, мс | Частка секунди (p95) |');
  console.log('|---|---|---|---|---|');
  const window = Math.min(60, chunks);
  const parts = /** @type {[string, number][]} */ ([
    ['перша хвилина', 0],
    ['середина', Math.max(0, Math.floor(chunks / 2) - window / 2)],
    ['остання хвилина', chunks - window],
  ]);
  for (const [name, from] of parts) {
    const slice = result.times.slice(from, from + window);
    const p95 = quantile(slice, 0.95);
    console.log(`| ${name} | ${from + 1}–${from + window} | ${mb(from * chunkBytes)}–${mb((from + window) * chunkBytes)} | ${num(quantile(slice, 0.5))} / ${num(p95)} / ${num(Math.max(...slice))} | ${Math.round(p95 / 10)} % |`);
  }
  const total = result.times.reduce((a, b) => a + b, 0);
  console.log('');
  console.log(`Сумарно: ${num(total / 1000)} с на ${chunks} с звуку; найдовша частина ${num(Math.max(...result.times))} мс.`);

  // Межа: p95 кожної повної хвилини проти розміру файлу посередині хвилини.
  const sizes = [];
  const p95s = [];
  for (let from = 0; from + 60 <= chunks; from += 60) {
    sizes.push(((from + 30) * chunkBytes) / 1e6);
    p95s.push(quantile(result.times.slice(from, from + 60), 0.95));
  }
  console.log('');
  if (sizes.length >= 2) {
    const { a, b } = linearFit(sizes, p95s);
    const limitMb = (1000 - a) / b;
    const limitMin = (limitMb * 1e6) / bytesPerMinute;
    const measuredMin = chunks / 60;
    const how = limitMin > measuredMin ? `екстраполяція: виміряно лише до ${num(measuredMin, 0)} хв` : 'у межах виміряного';
    console.log(`Межа: p95(append) ≈ ${num(a)} мс + ${num(b, 2)} мс/МБ × розмір файлу (за ${sizes.length} хв). 1 с досягається при ≈ ${num(limitMb, 0)} МБ ≈ ${num(limitMin, 0)} хв запису (${how}).`);
  } else {
    console.log('Межа: замало хвилин для апроксимації (потрібно щонайменше 2).');
  }

  console.log('');
  console.log(`2. Черга в реальному часі: Record, IndexedDB + OPFS, ${REALTIME_S} с, файл на старті ${mb(prefillBytes)} МБ (остання хвилина ${minutes}-хвилинного запису)`);
  console.log('');
  console.log('| Частин надійшло / у файлі | Найбільша черга, частин (з щойно надісланою) | Від надходження до запису у файл p50 / p95 / max, мс | Губиться при закритті, не більше |');
  console.log('|---|---|---|---|');
  const maxQueue = Math.max(...live.queue);
  const slowest = live.latency.indexOf(Math.max(...live.latency)) + 1;
  // Губиться: частина в буфері MediaRecorder (≤ 1 с) + частини, що чекали в черзі в найгірший момент.
  console.log(`| ${live.emitted} / ${live.saved} | ${maxQueue} | ${num(quantile(live.latency, 0.5))} / ${num(quantile(live.latency, 0.95))} / ${num(Math.max(...live.latency))} (частина ${slowest}) | ${1 + maxQueue} с (буфер MediaRecorder + черга) |`);
} finally {
  await browser.close();
  await server.close();
}
