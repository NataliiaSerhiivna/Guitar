import { defineConfig } from '@playwright/test';

const PORT = 5173;

export default defineConfig({
  testDir: 'e2e',
  // Беремо встановлений Chrome (цільовий браузер, ADR-0001), а не завантажуємо окремий Chromium.
  use: { baseURL: `http://localhost:${PORT}`, channel: 'chrome' },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
