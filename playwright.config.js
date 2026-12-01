import { defineConfig } from '@playwright/test';

// Не 5173 (типовий порт Vite), щоб не влучити в dev-сервер іншого проєкту.
const PORT = 5199;

export default defineConfig({
  testDir: 'e2e',
  // Беремо встановлений Chrome (цільовий браузер, ADR-0001), а не завантажуємо окремий Chromium.
  use: { baseURL: `http://localhost:${PORT}`, channel: 'chrome' },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
