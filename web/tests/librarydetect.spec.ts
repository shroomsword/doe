// The types of the library kept in the browser take part in detection: Detect finds the schema of the opened file among them,
// a browser type wins over a built-in one of the same id (and the status says so), the types are ranked by the opened file in
// Browse, and a type that does not compile is shown with its error and is not tried.

import { type Page, expect, test } from '@playwright/test';
import { EXAMPLE_BYTES, EXAMPLE_SCHEMA } from './fixture.js';

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
}

/** Put a schema in the editor, save it to the library as `name`, and start a new schema. */
async function keep(page: Page, name: string, text: string): Promise<void> {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
  await page.locator('#save-library').click();
  await page.locator('#library-name').fill(name);
  await page.locator('#library-go').click();
  await expect(page.locator('#library-dialog')).toBeHidden();
  await page.locator('#new-schema').click();
  await page.locator('#new-go').click();
  await expect(page.locator('.cm-content')).toHaveText('');
}

async function openExample(page: Page): Promise<void> {
  await page.setInputFiles('#open-input', { name: 'example.bin', mimeType: 'application/octet-stream', buffer: Buffer.from(EXAMPLE_BYTES) });
  await expect(page.locator('#status')).toContainText('example.bin, 16 bytes');
}

const MAGIC_ONLY = (id: string): string => `meta:\n  id: ${id}\nseq:\n  - id: magic\n    contents: "DOE"\n  - id: rest\n    size-eos: true\n`;

test('Detect finds the schema of the file among the types of the browser library, and opens it with the origin browser', async ({ page }) => {
  await ready(page);
  await keep(page, 'example', EXAMPLE_SCHEMA);
  await openExample(page);
  await page.locator('#detect').click();
  // the report stays; the status line goes on to say what was parsed
  await expect(page.locator('#detect-report')).toContainText('example parses the file', { timeout: 20_000 });
  await expect(page.locator('.cm-content')).toContainText('id: example');
  await expect(page.locator('#schemas li[data-origin="browser"]')).toHaveCount(1);
});

test('a browser type wins over a built-in type of its id in detection, and the status says what it hides', async ({ page }) => {
  await ready(page);
  await keep(page, 'tar', MAGIC_ONLY('tar'));
  await openExample(page);
  await page.locator('#detect').click();
  await expect(page.locator('#detect-report')).toContainText('tar parses the file (browser/tar.yaml hides library/tar.yaml (doe))', { timeout: 20_000 });
  await expect(page.locator('#schemas li[data-origin="browser"]')).toHaveCount(1);
  // and the status line of the parse says it as long as that type is the one in use
  await expect(page.locator('#status')).toContainText('tar.yaml (browser library) hides library/tar.yaml (doe)');
});

test('Browse ranks the browser types by the opened file, with their signatures', async ({ page }) => {
  await ready(page);
  await keep(page, 'example', EXAMPLE_SCHEMA);
  await openExample(page);
  await page.locator('#browse').click();
  await page.locator('#browse-rank').check();
  await expect(page.locator('#browse-list h4')).toContainText('Ranked', { timeout: 20_000 });
  const own = page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/example\.yaml$/ }) });
  await expect(own).toHaveCount(1);
  await expect(own.locator('.browse-tag', { hasText: 'signature' })).toHaveCount(1);
});

test('a browser type that does not compile is listed with its error and is not tried by Detect', async ({ page }) => {
  await ready(page);
  await keep(page, 'broken', 'meta:\n  id: broken\nseq:\n  - id: x\n    type: no_such_type\n');
  await keep(page, 'good', MAGIC_ONLY('good'));
  await openExample(page);
  await page.locator('#browse').click();
  const broken = page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/broken\.yaml$/ }) });
  await expect(broken.locator('.browse-error')).toHaveCount(1, { timeout: 20_000 });
  await page.locator('#browse-close').click();
  await page.locator('#detect').click();
  await expect(page.locator('#detect-report')).toContainText('good parses the file', { timeout: 20_000 });
  await expect(page.locator('#detect-report')).not.toContainText('broken');
});
