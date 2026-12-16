# Архітектурні рішення (ADR)

Кожне рішення — окремий файл за шаблоном [0000-template.md](0000-template.md). Прийняте рішення не переписується: якщо його треба змінити, з'являється новий ADR, а старий отримує рядок «Уточнено:». Таблицю звіряє з файлами тест `test/architecture/adr-index.test.js`.

| ADR | Рішення | Статус | Уточнює | Уточнено |
|---|---|---|---|---|
| [0001](0001-pwa-in-browser.md) | PWA у браузері (Chrome/Edge), JavaScript | прийнято |  |  |
| [0002](0002-opfs-files-indexeddb-records.md) | великі дані у файлах OPFS, структуровані в IndexedDB | прийнято |  |  |
| [0003](0003-single-writer-per-store.md) | один записувач на кожне сховище | прийнято |  |  |
| [0004](0004-validate-imported-tabs.md) | таб з PDF/ASCII перевіряється схемою як зовнішні дані | прийнято |  | ADR-0012 |
| [0005](0005-pitch-detection-in-audioworklet.md) | розпізнавання висоти звуку в AudioWorklet | прийнято |  |  |
| [0006](0006-sequence-matching-not-timing.md) | перевірка за послідовністю нот, а не за часом удару | прийнято |  | ADR-0032 |
| [0007](0007-metronome-on-audio-clock.md) | метроном за годинником AudioContext | прийнято |  |  |
| [0008](0008-progress-derived-from-session-log.md) | статистика рахується з журналу подій | прийнято |  |  |
| [0009](0009-js-jsdoc-json-schema.md) | JavaScript + JSDoc + JSON Schema замість TypeScript | прийнято |  |  |
| [0010](0010-ui-vanilla-web-components.md) | UI на ванільному JS + Web Components | прийнято |  |  |
| [0011](0011-monophonic-listening-in-mvp.md) | у MVP розпізнаються лише одиночні ноти | прийнято |  |  |
| [0012](0012-tab-schema-in-domain-validator-port.md) | схема табу — дані в домені, перевірка — адаптер на ajv за портом TabValidator | прийнято | ADR-0004 |  |
| [0013](0013-tab-invariants-domain-function.md) | інваріанти табу, яких не виражає JSON Schema, — чиста доменна функція checkTabInvariants | прийнято |  |  |
| [0014](0014-bar-boundaries-from-barlines.md) | межі тактів у PDF — за векторними тактовими рисками, а надруковані номери лише для перевірки | прийнято |  |  |
| [0015](0015-parenthesized-notes-optional.md) | нота в дужках — одна позначка `parenthesized`, грати її не обов'язково | прийнято |  |  |
| [0016](0016-tab-schema-changes-before-storage.md) | зміни схеми табу до появи сховища — harmonicFret до 48, поле capo, tuning у порядку струн, Drop D | прийнято |  |  |
| [0017](0017-difficulty-formula-equal-weights.md) | формула складності — фіксовані межі, рівні ваги, ноти в дужках не рахуються | прийнято |  |  |
| [0018](0018-reader-writer-ports.md) | порти сховищ поділено на читача й записувача | прийнято | ADR-0003 |  |
| [0019](0019-import-ids-write-order-song-owner.md) | імпорт — ідентифікатори, порядок записів, власник пісні | прийнято | ADR-0002, ADR-0003, ADR-0018 |  |
| [0020](0020-design-tokens-single-file.md) | Змінні дизайну в одному файлі | прийнято |  |  |
| [0021](0021-note-pitch-and-detector.md) | висота ноти табу і детектор висоти — одна доменна функція, флажолети за таблицею, worklet через `?worker&url` | прийнято | ADR-0005, ADR-0016 | ADR-0030 |
| [0022](0022-settings-service-and-tuner-tunings.md) | налаштування — окремий сервіс ManageSettings; тюнер знає три строї | прийнято |  | ADR-0031 |
| [0023](0023-tab-view-own-svg.md) | таб малюємо власним SVG, а не alphaTab | прийнято |  |  |
| [0024](0024-paper-order-no-repeats.md) | курсор і `match` ідуть за тактами в порядку на папері; репризи й вольти не розпізнаються | прийнято |  |  |
| [0025](0025-listen-match-reducer.md) | «слухаю» — чистий редуктор `match`, допуски з дослідження як константи домену, сервіс Listen без записувачів | прийнято | ADR-0006, ADR-0011, ADR-0015, ADR-0021 | ADR-0030, ADR-0032 |
| [0026](0026-practice-journal-and-progress.md) | журнал занять — Practice обгортає Listen і пише спробу, Progress рахує статистику, день — порт Calendar | прийнято | ADR-0003, ADR-0008, ADR-0025 | ADR-0027 |
| [0027](0027-metronome-tempo-loop.md) | метроном за сіткою годинника аудіо, темп лише для кліків і журналу, зациклення — прохід за проходом | прийнято | ADR-0006, ADR-0007, ADR-0024, ADR-0026 |  |
| [0028](0028-recordings-owner-recovery.md) | записи гри — один власник обох сховищ, відновлення за планом, позначка «живий» на Web Locks | прийнято | ADR-0002, ADR-0003, ADR-0018 |  |
| [0029](0029-offline-service-worker-update-after-recording.md) | офлайн через згенерований service worker, оновлення кнопкою після запису, `persist()` під час запуску | прийнято | ADR-0001, ADR-0022, ADR-0028 |  |
| [0030](0030-onset-octave-continuation.md) | рівень кадру в `PitchEvent`; правило «згасання на октаву — не новий початок» — лише в тюнері, у «слухаю» відхилено виміром | прийнято частково | ADR-0021, ADR-0025 |  |
| [0031](0031-tuner-octave-folding.md) | тюнер пам'ятає звучну ноту — згасання на октаву згортається до неї правилом ADR-0030; без медіани | прийнято | ADR-0022, ADR-0030 |  |
| [0032](0032-cursor-resync-rejected.md) | курсор `match` без повторної прив'язки — варіант «серія з K нот» відхилено виміром | прийнято — правило руху курсора без змін, повторну прив'язку В1 відхилено виміром | ADR-0006, ADR-0025 |  |
