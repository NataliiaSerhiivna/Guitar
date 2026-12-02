import { defineConfig } from '@playwright/test';

// Не 5173 (типовий порт Vite), щоб не влучити в dev-сервер іншого проєкту.
const PORT = 5199;

export default defineConfig({
  testDir: 'e2e',
  // Беремо встановлений Chrome (цільовий браузер, ADR-0001), а не завантажуємо окремий Chromium.
  use: { baseURL: `http://localhost:${PORT}`, channel: 'chrome' },
  projects: [
    // Звичайні e2e — на dev-сервері (SW у dev немає).
    { name: 'dev', testIgnore: 'offline/**' },
    // Офлайн (M13, ADR-0029) — на production-збірці: тест сам збирає й запускає `vite preview`, бо мусить його зупинити.
    { name: 'offline', testMatch: 'offline/**/*.spec.js' },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
