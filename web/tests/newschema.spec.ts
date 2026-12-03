// Starting a new schema: the button of the Schema pane and the key `n` empty the editor and forget the imports, after a
// question when the person has typed or added something that nothing could give back.

import { type Page, expect, test } from '@playwright/test';
import { loadExample } from './fixture.js';

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
}

const IMPORT = Buffer.from('meta:\n  id: extra\nseq: []\n');

test('the button is in the title bar, named, and with its key', async ({ page }) => {
  await ready(page);
  const button = page.locator('#pane-editor .pane-title #new-schema');
  await expect(button).toHaveAttribute('aria-label', 'New schema');
  await expect(button).toHaveAttribute('title', /\(n\)$/);
  await expect(button.locator('svg')).toHaveCount(1);
});

test('with nothing in the editor there is no question', async ({ page }) => {
  await ready(page);
  await page.locator('#new-schema').click();
  await expect(page.locator('#new-dialog')).toBeHidden();
  await expect(page.locator('.cm-content')).toHaveText('');
});

test('with a schema in the editor it asks first, and Cancel keeps everything', async ({ page }) => {
  await ready(page);
  await loadExample(page);
  await page.locator('#new-schema').click();
  await expect(page.locator('#new-dialog')).toBeVisible();
  await expect(page.locator('#new-text')).toHaveText('The text in the editor will be discarded. This cannot be undone.');
  await page.locator('#new-cancel').click();
  await expect(page.locator('#new-dialog')).toBeHidden();
  await expect(page.locator('.cm-content')).toContainText('id: example');
});

test('Discard and start new empties the editor and the imports, and the opened file stays', async ({ page }) => {
  await ready(page);
  await loadExample(page);
  await page.setInputFiles('#add-files', { name: 'extra.ksy', mimeType: 'text/plain', buffer: IMPORT });
  await expect(page.locator('#schemas')).toContainText('extra.ksy');
  await page.locator('#new-schema').click();
  await expect(page.locator('#new-text')).toHaveText('The text in the editor and the 1 imported file will be discarded. This cannot be undone.');
  await page.locator('#new-go').click();
  await expect(page.locator('#new-dialog')).toBeHidden();
  await expect(page.locator('.cm-content')).toHaveText('');
  await expect(page.locator('#schemas')).not.toContainText('extra.ksy');
  // the file that was opened is still there: a schema typed now parses it
  await expect(page.locator('#status')).not.toContainText('parsing…');
  await page.locator('.cm-content').click();
  await page.keyboard.insertText('meta:\n  id: magic_only\nseq:\n  - id: magic\n    contents: "DOE"\n');
  await expect(page.locator('#status')).toContainText('parsed as magic_only', { timeout: 10_000 });
});

test('n does the same as the button', async ({ page }) => {
  await ready(page);
  await loadExample(page);
  await page.locator('#pane-tree').focus();
  await page.keyboard.press('n');
  await expect(page.locator('#new-dialog')).toBeVisible();
  await page.locator('#new-go').click();
  await expect(page.locator('.cm-content')).toHaveText('');
});
