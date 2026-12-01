# Прототип парсера PDF (M2)

Одноразовий код для перевірки меж тактів перед повним парсером. Результати й висновки — у `docs/research/pdf-parser.md`, рішення — ADR-0014.
Це **не** код застосунку: правила шарів сюди не діють, тести не пишуться, повний парсер пишеться заново в `src/adapters` за ADR-0014.
Код збережено, щоб цифри з дослідження можна було відтворити.

PDF і .gp у репозиторій не потрапляють (примітка про авторські права в plan.md), тож шляхи до них передаються аргументами.

| Файл | Що робить |
|---|---|
| `geom.mjs` | pdfjs-dist → текст із координатами + прямокутники-обрамлення векторних підшляхів (з матрицею трансформацій) |
| `bars.mjs` | таб-стани, риски, номери тактів, ноти, події; `analyzeFile(pdf)` |
| `run.mjs` | один PDF: зведення, перші N тактів, звірка з ручною фікстурою JSON |
| `all.mjs` | прогін усіх PDF у теці (таблиця з розділу 1 дослідження) |
| `compare-gp.mjs` | чотири метрики проти .gp (alphaTab) і перевірка правила дужок (розділи 2–3) |
| `dump.mjs`, `dbg.mjs`, `gp-dump.mjs` | налагодження: сирий текст сторінки, риски одного стану, такти .gp |
| `bars-diag.mjs`, `events-diag.mjs` | діагностика метрик 1–2 (розділ 3 дослідження) |
| `marks.mjs` | де стоять позначки прийомів відносно стану (підготовка до повного парсера) |
| `render-spike/` | M7: такт табу через alphaTab і власний SVG, заміри (`run.mjs`, research/tab-rendering.md, ADR-0023) |

Повний парсер — `src/adapters/pdf-tab-parser.js`; його інструменти — `tools/parse-pdf.mjs` і `tools/compare-gp.mjs`.

```powershell
node tools/proto/run.mjs "C:/Users/User/Desktop/Гітара/Мовчати.pdf" test/fixtures/private/movchaty-bars-1-4.json
```

```powershell
node tools/proto/all.mjs "C:/Users/User/Desktop/Гітара"
```

```powershell
node tools/proto/compare-gp.mjs "C:/Users/User/Desktop/Гітара/Гарно так.pdf" "C:/Users/User/Desktop/Гітара/Гарно так.gp"
```
