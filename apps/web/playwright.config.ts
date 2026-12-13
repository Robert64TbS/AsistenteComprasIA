import { defineConfig, devices } from '@playwright/test';

/**
 * Flujos de aceptación de la Fase 9. Necesitan la app levantada (`docker compose up` o
 * `pnpm dev`) con la tienda DEMO y el asistente en modo demo, o con claves reales.
 * Correr: `pnpm --filter @asistente-compras/web e2e` (la primera vez: `npx playwright install`).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
});
