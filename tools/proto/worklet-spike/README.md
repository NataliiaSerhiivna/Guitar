# Прототип: AudioWorklet з імпортом у Vite (M8, ADR-0021)

Питання: як завантажити модуль AudioWorklet, що імпортує доменний YIN, щоб він працював і в `npm run dev`, і в `npm run build`.
`main.js` пробує два способи і пише результат у сторінку та `window.results`.

```powershell
npx vite build tools/proto/worklet-spike --outDir dist --emptyOutDir
```

```powershell
npx vite preview tools/proto/worklet-spike --port 4180
```

```powershell
npx vite tools/proto/worklet-spike --port 4181 --bypass-lock
```

Результат (2026-12-01, Vite 8.4.0, Chrome):

| Спосіб | dev | production-збірка |
|---|---|---|
| `import url from './w.js?worker&url'` | працює | працює: Vite збирає worklet з імпортами в один файл |
| `new URL('./w.js', import.meta.url)` | працює | **не працює**: сирий код вбудовано як `data:` URL, `Failed to resolve module specifier "./lib/answer.js"` |
