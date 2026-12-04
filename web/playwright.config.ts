import { defineConfig } from '@playwright/test';

// The pop-up for an error or a warning (doe.alerts) is off for the tests that were written before it: many cause an error on
// purpose and go on clicking, which a modal dialog would stop. alerts.spec.ts turns it on again.
const popupOff = (origin: string) => ({ origin, localStorage: [{ name: 'doe.alerts', value: '0' }] });

export default defineConfig({
  testDir: 'tests',
  webServer: [
    { command: 'node serve.mjs', url: 'http://127.0.0.1:4173/', reuseExistingServer: false },
    // doe --ide, with the page built into it (cargo build -p doe-cli after npm run build)
    { command: 'node local-server.mjs', url: 'http://127.0.0.1:4174/', reuseExistingServer: false, env: { PORT: '4174' } },
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173/',
    storageState: { cookies: [], origins: [popupOff('http://127.0.0.1:4173'), popupOff('http://127.0.0.1:4174')] },
  },
  projects: [
    { name: 'chromium', testIgnore: /local\.spec\.ts/, use: { browserName: 'chromium' } },
    { name: 'firefox', testIgnore: /local\.spec\.ts/, use: { browserName: 'firefox' } },
    { name: 'local', testMatch: /local\.spec\.ts/, use: { browserName: 'chromium', baseURL: 'http://127.0.0.1:4174/' } },
  ],
});
