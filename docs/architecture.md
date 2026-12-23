# Архітектура
Огляд за рівнями C4 — [C4.md](C4.md)

## Платформа
Веб-застосунок, що працює офлайн (PWA), у Chrome/Edge, JavaScript. Обґрунтування: ADR-0001.

## Шари (гексагональна архітектура)

```mermaid
flowchart TB
  UI["UI — src/ui<br/>Бібліотека · Імпорт/перевірка · Перегляд табу (власний SVG, ADR-0023) · Практика (в екрані пісні) · Тюнер · Журнал"]
  APP["Сервіси застосунку — src/app<br/>ImportTab · ManageSongs · ManageSettings · Tuner · Listen · Metronome · Practice · Record · Progress · AppUpdate · StorageGuard"]
  DOM["Домен — src/domain (чисті функції)<br/>модель табу + JSON Schema (дані) · інваріанти табу · складність · порівняння нот · підсумок · метроном (сітка кліків, темп проходу) · журнал і статистика · записи (план відновлення, список за днями) · висота ноти табу + нота↔частота + YIN + тюнер + налаштування"]
  PORTS["Порти — src/ports<br/>TabSource · TabValidator · сховища: читач і записувач для Tab · Song · Note · SessionLog · Recording · Settings, FileStore (ADR-0018)<br/>PitchStream · Recorder · LiveLocks · AudioClock · Waker · Logger · Clock · Calendar · Hasher · IdGenerator · Timer · AppUpdater · StoragePersistence"]
  AD["Адаптери — src/adapters<br/>PdfTabParser(pdf.js) · AsciiTabParser (не в MVP, M3 пропущено) · AjvTabValidator(ajv) · WebCrypto · IndexedDB · OPFS<br/>WebAudio+AudioWorklet(YIN) · MediaRecorder · Web Locks (LiveLocks) · AudioContext-метроном (AudioClock) · setInterval (Waker)<br/>Workbox (AppUpdater) · StorageManager (StoragePersistence) · setTimeout (Timer) · console (Logger) · сховища в пам'яті (лише тести)"]
  UI --> APP
  APP --> DOM
  APP --> PORTS
  AD -. реалізують .-> PORTS
  AD --> DOM
```

### Правила залежностей (перевіряє dependency-cruiser)
| Шар | Може імпортувати |
|---|---|
| `src/domain` | нічого |
| `src/ports` | `domain` (лише типи/моделі) |
| `src/app` | `domain`, `ports` |
| `src/adapters` | `domain`, `ports`, зовнішні бібліотеки, браузерні API |
| `src/ui` | `app` (і точка збирання `src/main.js`, де адаптери під'єднуються до сервісів) |

Адаптери під'єднуються до сервісів в одному місці, у точці збирання `src/main.js`: залежності передаються явно (DI через фабрики). Хто яке сховище отримує, вирішує функція `compose` (`src/app/compose.js`), яку `main.js` викликає зі справжніми адаптерами, а тест під'єднання — з адаптерами в пам'яті (ADR-0019). Для тестів є адаптери в пам'яті.

Порти сховищ (`src/ports/storage.js`) поділено на **читача** й **записувача** — два окремі об'єкти `{ reader, writer }` (ADR-0018). Записувача сховища отримує лише власник із таблиці «Сховища», решта — читача. Однаковість адаптерів у пам'яті і справжніх перевіряє спільний контракт `test/contracts/storage-contract.js`: у Node і в Chrome (Playwright).

### Черговість (CLAUDE.md, правило 11)
«Прочитати → змінити → записати» через `await` іде по черзі або атомарно:
- **сервіси** — одна черга промісів `createSerial()` (`src/app/serial.js`): ManageSongs, ManageSettings, Record, Metronome, Tuner (`reloadSettings`); ImportTab — черга за файлом, адаптер OPFS — за ім'ям файлу;
- **UI** — лічильники поколінь: відповідь, що прийшла після новішого запиту, виходу з екрана чи «Стоп», відкидається (`song-view`, `song-library`, `song-recordings`, `tuner-view`);
- вміст екрана UI замінює лише `fill()` з `src/ui/dom.js`: він відкидає `null`, як і `h()`. Пряме `replaceChildren` у `src/ui` забороняє ESLint.

Кожен такий захист має тест із двома одночасними викликами, який падає, якщо захист прибрати.

## Модель даних (домен)
```
Song { id, title, artist, status: 'imported'|'learning'|'learned', level?: 1..100, tabId?, sourceFileId, createdAt }   // level і tabId немає у вкладення; id незалежний (ADR-0019)
Tab  { id /* = sourceHash, ADR-0019 */, schemaVersion, sourceHash, tuning: [E4,B3,G3,D3,A2,E2] /* tuning[0] — 1-ша струна, ADR-0016 */, tempo?: BPM, capo?: 1..24, timeSignature?: [4,4],
       bars: Bar[] }
Bar  { index, events: Event[] }
Event{ index, notes: Note[] }              // одночасні ноти = одна подія
Note { string: 1..6, fret?: 0..24, harmonicFret?: 0..48, techniques: Technique[] }   // 1 = найтонша (E4); fret немає лише в X (mute); harmonicFret — <n> біля флажолета
Technique = 'slide'|'hammer'|'pull'|'bend'|'harmonic'|'artificial-harmonic'|'mute'|'parenthesized'   // перелік закритий; parenthesized — нота в дужках, грати не обов'язково (ADR-0015), джерело — src/domain/tab-schema.js
FragmentNote { id, songId, fromBar, toBar, text }
Recording    { id, songId, startedAt, durationMs, file, finalized: boolean, recovered?: true }   // durationMs оновлюється з кожною частиною; recovered — завершено відновленням (ADR-0028)
SessionEvent { id, songId, at, type: 'attempt-finished', durationMs, bpmPercent: 50..100 | null /* темп проходу; null — без метронома; події до M9 — 100 (ADR-0027) */, fromBar, toBar,
               accuracy, mistakes, problemBars[] }   // ADR-0026
Settings     { a4: 415..466 /* Гц, 440 */, tuningId: 'standard'|'half-step-down'|'drop-d' }   // один запис (ADR-0022)
```

### Схема табу і перевірка (ADR-0012)
- JSON Schema моделі `Tab` — дані в `src/domain/tab-schema.js`: стандартний JSON Schema, без імпортів і без розширень ajv.
- Порт `TabValidator.validate(raw) → {ok: true, tab} | {ok: false, errors: {path, message}[]}` повертає всі помилки у власному форматі, а не у форматі ajv.
- Адаптер `AjvTabValidator` — єдине місце, що імпортує `ajv`. `ImportTab` отримує його через DI в `src/main.js`.
- Після схеми адаптер викликає доменну функцію `checkTabInvariants(tab)` (ADR-0013): номери тактів строго зростають, у події не більше однієї ноти на струну. Ці правила стандартний JSON Schema не виражає. Інваріанти перевіряються лише тоді, коли схема пройшла.
- Доменні функції приймають лише перевірений `Tab` і повторно його не перевіряють.

## Сховища
| Дані | Де | Формат | Єдиний записувач |
|---|---|---|---|
| Оригінали (PDF; txt — коли буде ASCII, M3 пропущено) | OPFS `/sources/{hash}.{ext}` | файл | ImportTab |
| Розібрані таби | IndexedDB `tabs` | JSON + `schemaVersion` + `sourceHash` | ImportTab |
| Пісні | IndexedDB `songs` | об'єкт | ManageSongs |
| Нотатки | IndexedDB `notes` | FragmentNote | ManageSongs |
| Аудіозаписи | OPFS `/recordings/{id}.webm` | файл, дописується частинами | Record |
| Метадані записів | IndexedDB `recordings` | Recording | Record |
| Журнал занять | IndexedDB `sessions` | SessionEvent, лише додавання | Practice |
| Налаштування | IndexedDB `settings` | один запис: A4, стрій тюнера (ADR-0022); допуски «слухаю» — не тут, а константи домену (ADR-0025) | ManageSettings |

## Потоки даних

### 1. Імпорт табу
```mermaid
sequenceDiagram
  participant U as Користувачка
  participant I as ImportTab
  participant P as PdfTabParser (pdf.js)
  participant S as TabValidator (порт → AjvTabValidator)
  participant D as Домен
  participant R as OPFS /sources, IndexedDB tabs
  participant M as ManageSongs
  U->>I: обрала PDF
  I->>I: SHA-256 (Hasher) → Tab.id = sourceHash
  I->>P: розібрати
  P-->>I: сирий таб (струна за y, порядок за x, такти, техніки, темп)
  I->>S: validate(сирий таб + id + sourceHash) — до будь-якої доменної функції
  S-->>I: {ok, tab} / {ok: false, errors[]} — всі помилки разом
  I-->>U: екран перевірки (назва, виконавець, розмір; помилки й попередження групами; «Замінити таб?», якщо файл уже імпортовано)
  U->>I: підтвердила
  I->>S: validate(таб + розмір з екрана)
  I->>D: обчислити складність
  I->>R: 1) оригінал → OPFS, 2) Tab → IndexedDB
  I->>M: 3) додати / оновити пісню
```
Нічого не записується до підтвердження. Порядок «оригінал → таб → пісня» і повторний імпорт — ADR-0019.

### 2. Практика (режим «слухаю»)
```
Мікрофон → AudioWorklet (окремий потік) → YIN → PitchEvent{hz, confidence, rms, t}
→ Listen (лише читає A4 з settings): domain.trackOnset → початок ноти (ціле MIDI; правило продовження згасання з ADR-0030 у «слухаю» вимкнене — `LISTEN_TOLERANCES.continueDecay`)
→ domain.match(expected, attempt, midi) → {hit | optional | ringing | extra} і новий стан спроби → UI (курсор, колір)
   expected = domain.expectedSequence(tab, такти) — висоти з domain.notePitch (ADR-0021), такти в порядку на папері (ADR-0024)
→ кінець фрагмента або «Стоп» → domain.summarize → UI (підсумок)
→ Practice (обгортає Listen): stop() → domain.attemptEvent(підсумок, виділені такти, тривалість з Clock, bpmPercent) → SessionLog.append (ADR-0026)
Зациклення (M9, ADR-0027): кінець фрагмента → onPass(підсумок проходу) → Practice записує прохід → domain.nextPass (курсор на початок,
   «ще звучить» переноситься) — мікрофон не вимикається; «Стоп» записує незавершений останній прохід.
bpmPercent проходу: Practice підписаний на Metronome → domain.trackTempo → passBpmPercent (на кінець проходу; null, якщо метроном
   був вимкнений хоч частину проходу).
```
Listen нічого не записує; два одночасні старти йдуть по черзі. Журнал пише лише Practice: спробу без жодної почутої ноти не записує, повторні `stop()` — одна подія. Допуски — `LISTEN_TOLERANCES` у домені, обрані на записі (research/listening.md, ADR-0025).

### 3. Запис
```
Старт: дозвіл на мікрофон (до черги) → Web Lock «живий» → recordings {finalized: false} → MediaRecorder(timeslice 1 с)
Кожна частина: OPFS append(/recordings/{id}.webm) → recordings.durationMs (збій — лише в журнал)
Збій append / мікрофон від'єднано → той самий «Стоп» (автостоп) → onEnded → UI показує причину
«Стоп»: остання частина → recordings.finalized = true → відпустити Web Lock
Запуск застосунку: файли OPFS → незавершені метадані → пропустити живі (Web Lock зайнятий) → domain.planRecovery
   → з непорожнім файлом: finalized = true, recovered = true · без файлу чи з порожнім: видалити метадані й файл · файл без метаданих: видалити
Видалення: метадані → файл
```
Обидва сховища пише лише Record (ADR-0028): узгодженість OPFS ↔ IndexedDB тримає порядок кроків в одному сервісі. Старт, зупинка, відновлення, видалення й список — однією чергою; частини одного запису — своїм ланцюжком. Ціна дописування на довгому записі — research/recording.md.

### 4. Тюнер
Той самий PitchStream → Tuner (стрій і A4 читає з `settings`) → domain.tunerStep (стан `trackOnset` з `TUNER_TOLERANCES` на підписку: кадр згасання на октаву згорнуто до звучної ноти, ADR-0030, ADR-0031) → tunerReading: найближча струна, відхилення в центах → UI.
Зміни строю й A4 записує ManageSettings; тюнер підхоплює їх без перезапуску мікрофона (ADR-0022).

Worklet (`src/adapters/audio/pitch-worklet.js`) завантажується через `?worker&url`: Vite збирає його разом з доменним YIN в один файл. `new URL(…, import.meta.url)` у production-збірці ламається (ADR-0021).

### 5. Метроном
```
Waker (setInterval 25 мс) → Metronome.tick → domain.clicksDue(сітка, AudioClock.currentTime, вікно 100 мс) → AudioClock.click(час, сильна доля)
UI: темп = базовий (tab.tempo або 90) × 50–100 % → Metronome.configure → domain.retime (з наступного кліку)
```
Кліки плануються за `AudioContext.currentTime` з наперед заданим вікном (ADR-0007). k-й клік — `anchor + k·доля`, без накопичення; кліки, які таймер проспав, пропускаються, а не грають пачкою (ADR-0027). Metronome нічого не читає й не пише; старти й зупинки — по черзі. Темп не впливає на перевірку нот (ADR-0006), лише на кліки й `bpmPercent` у журналі. Вимір у Chrome (звичайна і фонова вкладка) — `e2e/metronome.spec.js`, research/metronome.md.

### 6. Прогрес
Practice.settled() (дочекатися розпочатих записів) → `SessionLog` + пісні (назви) → Progress → `domain.journalStats(журнал, Calendar.dayOf)` → екран «Журнал»: загалом, по піснях, за днями. Окремої таблиці статистики немає (ADR-0008). Межу доби дає порт Calendar (Intl), тож перехід на літній час її не зсуває (ADR-0026).

### 7. Офлайн і оновлення (ADR-0029)
```
Збирання: vite build → vite-plugin-pwa (generateSW) → dist/sw.js з precache-маніфестом → tools/check-precache.mjs (кожен файл dist/ у маніфесті, інакше збірка падає)
Перший візит (онлайн): SW встановлюється, кешує всю збірку → з наступного відкриття сторінка, worker pdfjs і AudioWorklet — з кешу
Нова версія: SW чекає → «Доступна нова версія» → «Оновити» → AppUpdate.activate: чекати Record.busyAnywhere() = false
   (своя вкладка + позначки «живий» усіх вкладок, Web Locks) → skipWaiting → 10 с без перезавантаження: «перезавантажте вручну»
   → нова версія керує сторінкою (у кожній вкладці) → AppUpdate.reload: чекати кінця запису в цій вкладці → перезавантажити
Нова версія БД (versionchange) посеред запису: з'єднання закривається лише після «Стоп» (closeWhenReady → Record.idle)
Запуск: StorageGuard.protect → persisted()? → інакше persist() → рядок унизу бічної панелі
```
Кеш SW (Cache Storage) пише лише сам service worker (Workbox), застосунок його не торкається, тож у таблиці «Сховища» його немає. Від Record сервіс AppUpdate отримує лише `busy`/`idle` і нічого не пише. Офлайн перевіряють e2e на production-збірці зі **зупиненим** сервером (`e2e/offline/`).

## Зовнішні залежності
| Залежність | Навіщо | Статус |
|---|---|---|
| Vite | збирання | — |
| vite-plugin-pwa 2.0 (devDependency; тягне `workbox-build`) | генерує service worker з precache-маніфестом і маніфест PWA (ADR-0029) | MIT |
| workbox-window 7.4 | реєстрація SW і подія «нова версія чекає» у браузері; імпортує віртуальний модуль `virtual:pwa-register` лише в `src/adapters/pwa.js` (ADR-0029) | MIT |
| pdfjs-dist 4.10.38 | текст PDF із координатами і векторна графіка (тактові риски, ADR-0014); працює і в Node, тож парсер тестується без браузера | Apache-2.0 |
| ajv | JSON Schema; імпортується лише в адаптері `AjvTabValidator` (ADR-0012) | — |
| idb 8 | обгортка IndexedDB; імпортується лише в `src/adapters/indexeddb/` | ISC (перевірено 2026-12-01) |
| alphaTab (`@coderline/alphatab` 1.9.0) | читання .gp для еталона M2 і спайк рендерингу M7 (devDependency, лише `tools/`); таб у застосунку малює власний SVG (ADR-0023, research/tab-rendering.md) | MPL-2.0 (перевірено 2026-12-01) |
| власний YIN | розпізнавання висоти звуку (`src/domain/yin.js`, ADR-0021): синусоїди ±2 центи, справжня гітара — research/pitch.md | `pitchy` не знадобився |
| node:test | тести домену й сервісів | вбудовано в Node 22 |
| Playwright | E2E, фейковий мікрофон (`--use-fake-device-for-media-stream`, `--use-file-for-fake-audio-capture`) | — |
| ESLint (+ `@eslint/js`, `globals` для flat-конфігу), dependency-cruiser | стиль, правила шарів; ESLint `no-undef` забороняє браузерні/Node API у `domain`, `ports`, `app` | — |

Середовище: Node 22.14, npm 10.9, git 2.37, Chrome, Edge (перевірено 2026-11-30).

## Відомі ризики (перевірити першими)
1. **Межі тактів у PDF.** ~~Чи можна визначити межі за номерами тактів?~~ **Перевірено прототипом (2026-12-01):** межі беруться з векторних рисок, номери — лише для перевірки (ADR-0014, `docs/research/pdf-parser.md`). Лишається ризик PDF з інших редакторів.
2. **«Звук, що тягнеться» і шум мікрофона.** Допуски підбираються експериментом.
3. **Браузер.** Синхронний доступ до OPFS є лише у worker; Safari не цільовий. Сховище може бути очищене браузером, тому `navigator.storage.persist()`. **M13:** `persist()` під час запуску (StorageGuard), стан — рядок у бічній панелі; Chrome дає дозвіл евристикою, тож він не гарантований (ADR-0029).
