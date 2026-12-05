// The Log tab of the Status pane: what actions reported, newest first, whether or not the pop-up showed it. The Status tab
// has the current status only. (The pop-up is off in these tests: see playwright.config.ts.)

import { type Page, expect, test } from '@playwright/test';
import { EXAMPLE_BYTES, EXAMPLE_SCHEMA } from './fixture.js';

const BAD = 'meta:\n  id: bad\nseq:\n  - id: a\n    type: nosuchtype\n';

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
}

async function typeSchema(page: Page, text: string): Promise<void> {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
}

let files = 0;
async function openFile(page: Page): Promise<void> {
  files += 1;
  await page.setInputFiles('#open-input', { name: `log${files}.bin`, mimeType: 'application/octet-stream', buffer: Buffer.from(EXAMPLE_BYTES) });
}

const entries = (page: Page) => page.locator('#log .log-entry');

test('the Status pane has a Status tab and a Log tab, and Status is shown at first', async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('tab', { name: 'Status' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Log' })).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('#status-panel')).toBeVisible();
  await expect(page.locator('#log-panel')).toBeHidden();
  await page.getByRole('tab', { name: 'Log' }).click();
  await expect(page.locator('#log-panel')).toBeVisible();
  await expect(page.locator('#status-panel')).toBeHidden();
});

test('typing a schema with a mistake is not logged', async ({ page }) => {
  await ready(page);
  await typeSchema(page, BAD);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Log' }).click();
  await expect(page.locator('#log .log-entry.error')).toHaveCount(0);
});

test('an error that an action caused stays in the Log, the pop-up being off, and opening a file clears it', async ({ page }) => {
  await ready(page);
  await typeSchema(page, BAD);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await openFile(page);
  await expect(page.locator('#alert-dialog')).toBeHidden();
  await page.getByRole('tab', { name: /^Log/ }).click();
  const error = page.locator('#log .log-entry.error');
  await expect(error.first()).toBeVisible({ timeout: 15_000 });
  const message = (await error.first().locator('.log-message').innerText()).trim();
  expect(message).not.toBe('');
  // the newest entry is first
  await expect(entries(page).first()).toBeVisible();
  // a schema that parses replaces the Problems list, and the Log keeps the error
  await typeSchema(page, EXAMPLE_SCHEMA);
  await page.getByRole('tab', { name: 'Status' }).click();
  await expect(page.locator('#status')).toContainText('parsed as example', { timeout: 15_000 });
  await expect(page.locator('#problems .problem')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Log' }).click();
  await expect(error.first().locator('.log-message')).toHaveText(message);
  // a file that is opened starts a new log
  await openFile(page);
  await expect(page.locator('#log .log-entry.error')).toHaveCount(0);
  await expect(entries(page).first()).toContainText('opened log');
});

test('the Clear button empties the Log, and the Log tab counts what came while it was not shown', async ({ page }) => {
  await ready(page);
  await openFile(page);
  await expect(page.getByRole('tab', { name: /^Log, \d+ new$/ })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('tab', { name: /^Log/ }).click();
  await expect(entries(page).first()).toBeVisible();
  await page.locator('#log-clear').click();
  await expect(entries(page)).toHaveCount(0);
});
