// The pop-up for an error or a warning: a modal dialog that an action opens, that has to be dismissed, and that leaves the
// layout of the Status pane as it is. Typing never opens it. (The other tests run with the pop-up off: see playwright.config.ts.)

import { type Page, expect, test } from '@playwright/test';
import { EXAMPLE_BYTES, EXAMPLE_SCHEMA } from './fixture.js';

// the pop-up is on at first: no saved choice
test.use({ storageState: { cookies: [], origins: [] } });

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
/** Open a file: an action (each time a file of another name, so that the page sees a new one). */
async function openFile(page: Page): Promise<void> {
  files += 1;
  await page.setInputFiles('#open-input', { name: `file${files}.bin`, mimeType: 'application/octet-stream', buffer: Buffer.from(EXAMPLE_BYTES) });
}

const problems = (page: Page) => page.locator('#problems .problem');

test('typing a schema with a mistake never pops up: it is in the editor and the Status pane', async ({ page }) => {
  await ready(page);
  await typeSchema(page, BAD);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await expect(problems(page).first()).toBeVisible();
  // not even a little later
  await page.waitForTimeout(600);
  await expect(page.locator('#alert-dialog')).toBeHidden();
});

test('an action that goes wrong pops up a dialog with the problems, OK dismisses it, and the Status pane keeps them', async ({ page }) => {
  await ready(page);
  await typeSchema(page, BAD);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await openFile(page);
  const dialog = page.locator('#alert-dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toHaveAttribute('role', 'alertdialog');
  await expect(page.locator('#alert-title')).toHaveText(/^Errors?$/);
  await expect(page.locator('#alert-list li').first()).toContainText('Error');
  // the Status pane is shown, so there is no button to show it
  await expect(page.locator('#alert-show')).toBeHidden();
  await expect(page.locator('#alert-ok')).toBeFocused();
  await page.locator('#alert-ok').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#pane-status')).toBeVisible();
  await expect(problems(page).first()).toBeVisible();
});

test('with the Status pane closed the pop-up still opens, and dismissing it does not open the pane; its button does', async ({ page }) => {
  await ready(page);
  await page.locator('#pane-status .pane-close').click();
  await expect(page.locator('#pane-status')).toBeHidden();
  await typeSchema(page, BAD);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  // typing: nothing pops up and the pane stays closed
  await expect(page.locator('#alert-dialog')).toBeHidden();
  await expect(page.locator('#pane-status')).toBeHidden();
  await openFile(page);
  await expect(page.locator('#alert-dialog')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#alert-show')).toBeVisible();
  await expect(page.locator('#alert-note')).toContainText('hidden');
  // Esc, OK and the X dismiss it and leave the pane closed
  await page.keyboard.press('Escape');
  await expect(page.locator('#alert-dialog')).toBeHidden();
  await expect(page.locator('#pane-status')).toBeHidden();
  // the problem comes back as news once it has gone: fix the schema, then break it again
  await typeSchema(page, EXAMPLE_SCHEMA);
  await expect(page.locator('#status')).toContainText('parsed as example', { timeout: 15_000 });
  await typeSchema(page, BAD);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await openFile(page);
  await expect(page.locator('#alert-dialog')).toBeVisible({ timeout: 15_000 });
  await page.locator('#alert-show').click();
  await expect(page.locator('#alert-dialog')).toBeHidden();
  await expect(page.locator('#pane-status')).toBeVisible();
});

test('the same problem is not popped up again, as long as it has not gone', async ({ page }) => {
  await ready(page);
  await typeSchema(page, BAD);
  await openFile(page);
  await expect(page.locator('#alert-dialog')).toBeVisible({ timeout: 15_000 });
  await page.locator('#alert-ok').click();
  await expect(page.locator('#alert-dialog')).toBeHidden();
  // another action, the same problem
  await openFile(page);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await page.waitForTimeout(600);
  await expect(page.locator('#alert-dialog')).toBeHidden();
});

test('the setting in the Panes dialog turns the pop-up off, and is kept', async ({ page }) => {
  await ready(page);
  await page.locator('#panes-button').click();
  const box = page.locator('#alerts-on');
  await expect(box).toBeChecked();
  await box.uncheck();
  await page.locator('#panes-close').click();
  await typeSchema(page, BAD);
  await openFile(page);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await expect(problems(page).first()).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.locator('#alert-dialog')).toBeHidden();
  // kept across a reload
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
  await page.locator('#panes-button').click();
  await expect(page.locator('#alerts-on')).not.toBeChecked();
});

test('the pop-up has a checkbox that turns it off, the same setting as in the Panes dialog, and no sentence about the Status pane', async ({ page }) => {
  await ready(page);
  await typeSchema(page, BAD);
  await openFile(page);
  const dialog = page.locator('#alert-dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#alert-note')).not.toContainText('Status pane too');
  await expect(dialog).not.toContainText('Panes dialog');
  await expect(dialog.locator('#alert-on')).toBeChecked();
  await dialog.locator('#alert-on').uncheck();
  await page.locator('#alert-ok').click();
  await page.locator('#panes-button').click();
  await expect(page.locator('#alerts-on')).not.toBeChecked();
  await page.locator('#alerts-on').check();
  await page.locator('#panes-close').click();
  // a change in the Panes dialog shows in the pop-up too (the problem has to come back as news first)
  await typeSchema(page, EXAMPLE_SCHEMA);
  await expect(page.locator('#status')).toContainText('parsed as example', { timeout: 15_000 });
  await typeSchema(page, BAD);
  await expect(page.locator('#status')).toContainText('the schema has problems', { timeout: 15_000 });
  await openFile(page);
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.locator('#alert-on')).toBeChecked();
});
