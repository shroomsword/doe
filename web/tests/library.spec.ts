// The library of types kept in the browser: a schema is saved from the editor, listed in the type browser as the Browser
// source, used, edited, renamed and deleted, and it hides a built-in type of the same id, which the list and the status say.

import { type Page, expect, test } from '@playwright/test';
import { loadExample } from './fixture.js';

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
}

async function typeSchema(page: Page, text: string): Promise<void> {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
}

async function save(page: Page, name?: string): Promise<void> {
  await page.locator('#save-library').click();
  await expect(page.locator('#library-dialog')).toBeVisible();
  if (name !== undefined) await page.locator('#library-name').fill(name);
  await page.locator('#library-go').click();
  await expect(page.locator('#library-dialog')).toBeHidden();
}

const TAR = 'meta:\n  id: tar\n  title: A tar of my own\nseq: []\n';

test('the button is in the Schema pane, named, and there is nothing to save in an empty editor', async ({ page }) => {
  await ready(page);
  const button = page.locator('#pane-editor .pane-title #save-library');
  await expect(button).toHaveAttribute('aria-label', 'Save to the browser library');
  await expect(button.locator('svg')).toHaveCount(1);
  await button.click();
  await expect(page.locator('#library-dialog')).toBeHidden();
  await expect(page.locator('#status')).toContainText('no schema to save');
});

test('a schema is saved under its id, listed as a browser type, and kept across a reload', async ({ page }) => {
  await ready(page);
  await loadExample(page);
  await page.locator('#save-library').click();
  await expect(page.locator('#library-title')).toHaveText('Save to the browser library');
  await expect(page.locator('#library-name')).toHaveValue('example');
  await expect(page.locator('#library-go')).toHaveText('Save');
  await page.locator('#library-go').click();
  await expect(page.locator('#status')).toContainText('Saved example.yaml to the browser library');

  await page.reload();
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
  await page.locator('#browse').click();
  const item = page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/example\.yaml$/ }) });
  await expect(item).toHaveCount(1);
  await expect(item.locator('.browse-chip.browser')).toHaveText('browser');
});

test('the filter button has a box for each source, and the list follows them', async ({ page }) => {
  await ready(page);
  await loadExample(page);
  await save(page);
  await page.locator('#browse').click();
  const all = await page.locator('#browse-list li').count();
  await page.locator('#browse-source-button').click();
  const menu = page.locator('#browse-sources');
  await expect(menu).toBeVisible();
  await expect(menu.locator('label', { hasText: 'All sources' }).locator('input')).toBeChecked();
  // only the Browser source
  await menu.locator('label', { hasText: 'All sources' }).locator('input').uncheck();
  await expect(page.locator('#browse-list li')).toHaveCount(0);
  await menu.locator('label', { hasText: /^Browser/ }).locator('input').check();
  await expect(page.locator('#browse-list li')).toHaveCount(1);
  await expect(page.locator('#browse-source-button')).toHaveClass(/active/);
  // two sources together, then all of them again
  await menu.locator('label', { hasText: /^Editor/ }).locator('input').check();
  expect(await page.locator('#browse-list li').count()).toBeGreaterThan(1);
  await menu.locator('label', { hasText: 'All sources' }).locator('input').check();
  await expect(page.locator('#browse-list li')).toHaveCount(all);
  await expect(page.locator('#browse-source-button')).not.toHaveClass(/active/);
  // Esc closes the menu first, and then the dialog
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.locator('#browse-dialog')).toBeVisible();
});

test('a browser type with the id of a built-in one hides it, and the list says so', async ({ page }) => {
  await ready(page);
  await typeSchema(page, TAR);
  await page.locator('#save-library').click();
  await expect(page.locator('#library-text')).toContainText('The id tar hides library/tar.yaml (doe)');
  await page.locator('#library-go').click();
  await page.locator('#browse').click();
  await expect(page.locator('#browse-shadow')).toContainText('1 browser type hides built-in types: tar hides library/tar.yaml (doe).');
  const own = page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/tar\.yaml$/ }) });
  await expect(own.locator('.browse-chip.hides')).toContainText('hides library/tar.yaml');
  const builtIn = page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^library\/tar\.yaml$/ }) });
  await expect(builtIn.locator('.browse-chip.hidden')).toHaveText('hidden by browser/tar.yaml');
});

test('Use puts the type in the editor with the origin browser, and the status says what it hides', async ({ page }) => {
  await ready(page);
  await typeSchema(page, TAR);
  await save(page);
  await page.locator('#new-schema').click();
  await page.locator('#new-go').click();
  await page.locator('#browse').click();
  const own = page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/tar\.yaml$/ }) });
  await own.locator('button', { hasText: 'Use' }).click();
  await expect(page.locator('#browse-dialog')).toBeHidden();
  await expect(page.locator('.cm-content')).toContainText('A tar of my own');
  await expect(page.locator('#schemas li[data-origin="browser"]')).toHaveCount(1);
  await expect(page.locator('#status')).toContainText('tar.yaml (browser library) hides library/tar.yaml (doe)', { timeout: 10_000 });
});

test('Edit opens the type to change it, and saving it again replaces it with no question', async ({ page }) => {
  await ready(page);
  await typeSchema(page, 'meta:\n  id: mine\nseq: []\n');
  await save(page);
  await page.locator('#new-schema').click();
  await page.locator('#new-go').click();
  await page.locator('#browse').click();
  await page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/mine\.yaml$/ }) }).locator('button', { hasText: 'Edit' }).click();
  await expect(page.locator('.cm-content')).toContainText('id: mine');
  await typeSchema(page, 'meta:\n  id: mine\ndoc: changed\nseq: []\n');
  await page.locator('#save-library').click();
  await expect(page.locator('#library-name')).toHaveValue('mine');
  await expect(page.locator('#library-go')).toHaveText('Save');
  await page.locator('#library-go').click();
  await page.locator('#browse').click();
  await expect(page.locator('#browse-list li', { hasText: 'changed' })).toHaveCount(1);
});

test('a name that is in the library is a replacement, and Rename and Delete work', async ({ page }) => {
  await ready(page);
  await typeSchema(page, 'meta:\n  id: first\nseq: []\n');
  await save(page);
  await page.locator('#new-schema').click();
  await page.locator('#new-go').click();
  await typeSchema(page, 'meta:\n  id: second\nseq: []\n');
  await page.locator('#save-library').click();
  await page.locator('#library-name').fill('first');
  await expect(page.locator('#library-text')).toContainText('A type named first is in the library already.');
  await expect(page.locator('#library-go')).toHaveText('Replace');
  await page.locator('#library-name').fill('second');
  await expect(page.locator('#library-go')).toHaveText('Save');
  await page.locator('#library-go').click();

  await page.locator('#browse').click();
  const row = (name: string) => page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: new RegExp(`^browser/${name}\\.yaml$`) }) });
  await expect(row('first')).toHaveCount(1);
  await expect(row('second')).toHaveCount(1);
  // rename into a folder
  await row('first').locator('button', { hasText: 'Rename' }).click();
  await page.locator('#library-name').fill('team/first');
  await page.locator('#library-go').click();
  await expect(row('team/first')).toHaveCount(1);
  await expect(row('first')).toHaveCount(0);
  // delete asks, and Cancel keeps it
  await row('second').locator('button', { hasText: 'Delete' }).click();
  await expect(page.locator('#library-text')).toContainText('will be taken out of the browser library');
  await page.locator('#library-cancel').click();
  await expect(row('second')).toHaveCount(1);
  await row('second').locator('button', { hasText: 'Delete' }).click();
  await page.locator('#library-go').click();
  await expect(row('second')).toHaveCount(0);
});

test('the imports that were added are saved with the schema, and come back with it', async ({ page }) => {
  await ready(page);
  await typeSchema(page, 'meta:\n  id: main_type\n  imports:\n    - extra\nseq: []\n');
  await page.setInputFiles('#add-files', { name: 'extra.yaml', mimeType: 'text/plain', buffer: Buffer.from('meta:\n  id: extra\nseq: []\n') });
  await page.locator('#save-library').click();
  await expect(page.locator('#library-imports-text')).toContainText('Also save the 1 import used (extra.yaml)');
  await page.locator('#library-go').click();
  await page.locator('#new-schema').click();
  await page.locator('#new-go').click();
  await expect(page.locator('#schemas')).not.toContainText('extra.yaml');
  await page.locator('#browse').click();
  await page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/main_type\.yaml$/ }) }).locator('button', { hasText: 'Use' }).click();
  await expect(page.locator('#schemas')).toContainText('extra.yaml');
  await expect(page.locator('#schemas li[data-origin="browser"]')).toHaveCount(2);
});
