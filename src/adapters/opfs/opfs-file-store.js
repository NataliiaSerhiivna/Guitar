// Адаптер OPFS (ADR-0002, ADR-0018) для порту файлів src/ports/storage.js.
// Одна папка OPFS — одне сховище з одним записувачем: `/sources` (ImportTab), `/recordings` (Record, ADR-0028).
// Працює в головному потоці через асинхронний API (createWritable); синхронний доступ потрібен лише у worker.
import { assertFileName, isBrowserTempFile, toBlob } from '../storage-rules.js';

export const SOURCES_FOLDER = 'sources';
export const RECORDINGS_FOLDER = 'recordings';

/**
 * Помилка «не знайдено» — це «немає», а не збій; решта помилок прокидається далі.
 * @template T
 * @param {Promise<T>} action
 * @returns {Promise<T | undefined>}
 */
async function unlessNotFound(action) {
  try {
    return await action;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return undefined;
    throw error;
  }
}

/**
 * Записує дані у файл одним завершеним записом: createWritable пише в тимчасову копію,
 * а `close()` атомарно підміняє файл. Якщо запис зламався — `abort()`, файл лишається як був.
 * @param {FileSystemFileHandle} handle
 * @param {Blob} data
 * @param {boolean} append true — дописати в кінець, false — перезаписати
 */
async function writeOnce(handle, data, append) {
  const writable = await handle.createWritable({ keepExistingData: append });
  try {
    if (append) {
      const { size } = await handle.getFile();
      await writable.write({ type: 'write', position: size, data });
    } else {
      await writable.write(data);
    }
    await writable.close();
  } catch (error) {
    // Якщо зламався сам close() (наприклад, QuotaExceededError), abort() на закритому потоці кине
    // TypeError і сховає справжню причину. Тож помилку abort() ігноруємо, а прокидаємо оригінальну.
    await writable.abort().catch(() => {});
    throw error;
  }
}

/**
 * Черга операцій над файлами: операції з одним ім'ям виконуються по одній, у порядку викликів.
 * Без неї два `append` без `await` між ними — lost update: обидва копіюють файл того самого розміру,
 * і останній `close()` затирає частину першого (однопотоковий JS, але між читанням і записом стоїть
 * `await`, як в ADR-0003). Черга живе в екземплярі адаптера: ADR-0003 дає папці одного записувача.
 */
function createFileQueue() {
  /** @type {Map<string, Promise<unknown>>} */
  const tails = new Map();

  /**
   * @template T
   * @param {string} name
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  return function serialized(name, task) {
    // Помилка попередньої операції — не причина не виконати наступну: її отримав свій викликач.
    const run = (tails.get(name) ?? Promise.resolve()).catch(() => {}).then(task);
    const tail = run.catch(() => {});
    tails.set(name, tail);
    // Не тримати в Map завершені черги (інакше вона росте з кожним новим ім'ям файлу).
    tail.then(() => {
      if (tails.get(name) === tail) tails.delete(name);
    });
    return run;
  };
}

/**
 * @param {FileSystemDirectoryHandle} dir
 * @returns {import('../../ports/storage.js').FileStore}
 */
export function createOpfsFileStore(dir) {
  /** @param {string} name */
  const fileHandle = (name) => unlessNotFound(dir.getFileHandle(name));
  const serialized = createFileQueue();

  return {
    reader: {
      async read(name) {
        assertFileName(name);
        // Копія байтів, а не File з getFile(): той — «живий» знімок, і після наступного write/append/delete
        // його читання кидає NotReadableError. Читання теж у черзі, щоб не потрапити на підміну файлу.
        // Файл може зникнути й між пошуком і читанням (браузер підміняє його на close() дописування іншої
        // вкладки): `NotFoundError` з будь-якого кроку — «немає», як обіцяє порт (`/code-review` фінального огляду).
        return serialized(name, () =>
          unlessNotFound(
            (async () => {
              const file = await (await dir.getFileHandle(name)).getFile();
              return new Blob([await file.arrayBuffer()], { type: file.type });
            })(),
          ),
        );
      },
      async exists(name) {
        assertFileName(name);
        return serialized(name, async () => (await fileHandle(name)) !== undefined);
      },
      async list() {
        /** @type {string[]} */
        const names = [];
        // @ts-ignore: entries() є в Chrome, але ще не в типах DOM lib.
        for await (const [name, handle] of dir.entries()) {
          if (handle.kind === 'file' && !isBrowserTempFile(name)) names.push(name);
        }
        return names.sort();
      },
    },
    writer: {
      async write(name, data) {
        assertFileName(name);
        const blob = toBlob(data); // копія байтів одразу, до черги: зміна масиву після виклику не діє
        await serialized(name, async () => writeOnce(await dir.getFileHandle(name, { create: true }), blob, false));
      },
      // Кожна частина — окремий запис із close() (рішення користувачки для M12): при падінні вкладки
      // губиться щонайбільше частина, яку саме дописували, а не всі з моменту відкриття файлу.
      async append(name, chunk) {
        assertFileName(name);
        const blob = toBlob(chunk);
        await serialized(name, async () => writeOnce(await dir.getFileHandle(name, { create: true }), blob, true));
      },
      async delete(name) {
        assertFileName(name);
        await serialized(name, () => unlessNotFound(dir.removeEntry(name)));
      },
    },
  };
}

/**
 * Сховище файлів у папці кореня OPFS (папку створює, якщо її немає).
 * @param {string} folder `SOURCES_FOLDER`, `RECORDINGS_FOLDER` або тестова папка
 */
export async function openOpfsFileStore(folder) {
  const root = await navigator.storage.getDirectory();
  return createOpfsFileStore(await root.getDirectoryHandle(folder, { create: true }));
}

/**
 * Видаляє папку з усіма файлами. Лише для тестів.
 * @param {string} folder
 */
export async function deleteOpfsFolder(folder) {
  const root = await navigator.storage.getDirectory();
  await unlessNotFound(root.removeEntry(folder, { recursive: true }));
}
