// Export and import of the library of types kept in the browser: a zip and single files, in their folders, and from files, a
// zip and a folder, with a choice for the names that are in the library already.

import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Download, type Page, expect, test } from '@playwright/test';
import { ZIP_LIMITS, crc32, makeZip, readZip } from '../src/zip.js';

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
}

/** Type a schema in the editor and save it to the library under `name`. */
async function saveType(page: Page, name: string, text: string): Promise<void> {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
  await page.locator('#save-library').click();
  await page.locator('#library-name').fill(name);
  await page.locator('#library-go').click();
  await expect(page.locator('#library-dialog')).toBeHidden();
}

const schema = (id: string): string => `meta:\n  id: ${id}\nseq: []\n`;

const row = (page: Page, path: string) => page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: new RegExp(`^browser/${path.replace('.', '\\.')}$`) }) });

async function openLibrary(page: Page): Promise<void> {
  await page.locator('#browse').click();
  await expect(page.locator('#browse-library')).toBeVisible();
}

async function bytesOf(download: Download): Promise<Uint8Array> {
  return new Uint8Array(readFileSync((await download.path()) ?? ''));
}

/** A zip with deflated files, as other tools make them (the zip of the page stores them). */
function deflatedZip(files: { path: string; text: string }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path);
    const data = Buffer.from(file.text);
    const packed = deflateRawSync(data);
    const crc = crc32(new Uint8Array(data));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += 30 + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

test('the CRC-32 of the bytes is the one that a zip keeps, and a zip that is made is read again with the folders and the text', async () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  const files = [
    { path: 'a.yaml', text: schema('a') },
    { path: 'team/ü.yaml', text: 'doc: déjà vu — ✓\n' },
  ];
  expect(await readZip(makeZip(files))).toEqual(files);
  expect(await readZip(makeZip([]))).toEqual([]);
});

test('a zip with deflated files is read, and what is not a zip is an error', async () => {
  const files = [{ path: 'x/y.yaml', text: schema('y').repeat(50) }];
  expect(await readZip(new Uint8Array(deflatedZip(files)))).toEqual(files);
  await expect(readZip(new TextEncoder().encode('just some text, long enough to have an end in it'))).rejects.toThrow('not a zip');
  expect(ZIP_LIMITS.files).toBeGreaterThan(100);
});

test('Export all as a zip writes the library with its folders, and the tools are there when the Browser source is shown', async ({ page }) => {
  await ready(page);
  await page.locator('#browse').click();
  await expect(page.locator('#browse-library')).toBeVisible();
  await expect(page.locator('#browse-export')).toBeVisible();
  await page.locator('#browse-export').click();
  await expect(page.locator('#export-all')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await saveType(page, 'first', schema('first'));
  await saveType(page, 'team/second', schema('second'));
  await openLibrary(page);
  await page.locator('#browse-export').click();
  const waiting = page.waitForEvent('download');
  await page.locator('#export-all').click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('doe-types.zip');
  expect((await readZip(await bytesOf(download))).map((file) => file.path).sort()).toEqual(['first.yaml', 'team/second.yaml']);
  // without the Browser source in the list, the tools are not
  await page.locator('#browse-source-button').click();
  await page.locator('#browse-sources label', { hasText: /^Browser/ }).locator('input').uncheck();
  await expect(page.locator('#browse-library')).toBeHidden();
});

test('Export the shown types takes the types that the filter leaves, as a zip, or as single files by their names', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { value: undefined }));
  await ready(page);
  await saveType(page, 'alpha', schema('alpha'));
  await saveType(page, 'team/beta', schema('beta'));
  await openLibrary(page);
  await page.locator('#browse-filter').fill('beta');
  await page.locator('#browse-export').click();
  let waiting = page.waitForEvent('download');
  await page.locator('#export-shown').click();
  expect((await readZip(await bytesOf(await waiting))).map((file) => file.path)).toEqual(['team/beta.yaml']);
  await page.locator('#browse-filter').fill('');
  const names: string[] = [];
  page.on('download', (download) => names.push(download.suggestedFilename()));
  await page.locator('#browse-export').click();
  waiting = page.waitForEvent('download');
  await page.locator('#export-files').click();
  await waiting;
  await expect.poll(() => [...names].sort()).toEqual(['alpha.yaml', 'beta.yaml']);
});

test('a zip is imported with its folders, and what is not a schema file is left out', async ({ page }) => {
  await ready(page);
  await openLibrary(page);
  await page.locator('#browse-import').click();
  await expect(page.locator('#import-dialog')).toBeVisible();
  await expect(page.locator('#import-go')).toBeDisabled();
  const zip = makeZip([
    { path: 'team/a.yaml', text: schema('a') },
    { path: 'team/b.ksy', text: schema('b') },
    { path: 'notes.txt', text: 'not a schema' },
    { path: '../escape.yaml', text: schema('escape') },
  ]);
  await page.setInputFiles('#import-files', { name: 'team-types.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(page.locator('#import-summary')).toContainText('From team-types.zip: 2 schema files');
  await expect(page.locator('#import-summary')).toContainText('2 other files were left out');
  await expect(page.locator('#import-conflict')).toBeHidden();
  await page.locator('#import-go').click();
  await expect(page.locator('#import-dialog')).toBeHidden();
  await expect(row(page, 'team/a.yaml')).toHaveCount(1);
  await expect(row(page, 'team/b.ksy')).toHaveCount(1);
  await expect(page.locator('#browse-list li', { hasText: 'escape' })).toHaveCount(0);
  await expect(page.locator('#status')).toContainText('Imported to the browser library: 2 added');
});

test('names that are in the library are replaced, kept under another name, or skipped, as chosen', async ({ page }) => {
  await ready(page);
  await saveType(page, 'dup', schema('old'));
  const zip = Buffer.from(makeZip([{ path: 'dup.yaml', text: schema('new') }, { path: 'fresh.yaml', text: schema('fresh') }]));
  const importIt = async (choice: 'replace' | 'both' | 'skip'): Promise<void> => {
    if (!(await page.locator('#browse-dialog').isVisible())) await openLibrary(page);
    await page.locator('#browse-import').click();
    await page.setInputFiles('#import-files', { name: 'x.zip', mimeType: 'application/zip', buffer: zip });
    await expect(page.locator('#import-conflict')).toBeVisible();
    await expect(page.locator('#import-conflict-text')).toContainText('dup.yaml');
    await page.locator(`input[name="import-conflict"][value="${choice}"]`).check();
    await page.locator('#import-go').click();
    await expect(page.locator('#import-dialog')).toBeHidden();
  };
  await importIt('skip');
  await expect(page.locator('#status')).toContainText('1 added, 1 skipped');
  await expect(row(page, 'dup.yaml')).toHaveCount(1);
  await importIt('both');
  await expect(row(page, 'dup_2.yaml')).toHaveCount(1);
  await expect(row(page, 'fresh_2.yaml')).toHaveCount(1);
  await expect(page.locator('#status')).toContainText('2 saved under another name');
  await importIt('replace');
  await expect(page.locator('#status')).toContainText('replaced');
  await page.locator('#browse-list li', { has: page.locator('.browse-path', { hasText: /^browser\/dup\.yaml$/ }) }).locator('button', { hasText: 'View' }).click();
  await expect(page.locator('#browse-reader-text')).toContainText('id: new');
});

test('single files, a folder and a zip with deflated files are imported', async ({ page }) => {
  await ready(page);
  await openLibrary(page);
  await page.locator('#browse-import').click();
  await page.setInputFiles('#import-files', [
    { name: 'one.yaml', mimeType: 'text/plain', buffer: Buffer.from(schema('one')) },
    { name: 'two.ksy', mimeType: 'text/plain', buffer: Buffer.from(schema('two')) },
  ]);
  await expect(page.locator('#import-summary')).toContainText('From 2 files: 2 schema files');
  await page.locator('#import-go').click();
  await expect(row(page, 'one.yaml')).toHaveCount(1);

  const folder = mkdtempSync(join(tmpdir(), 'doe-types-'));
  mkdirSync(join(folder, 'sub'));
  writeFileSync(join(folder, 'three.yaml'), schema('three'));
  writeFileSync(join(folder, 'sub', 'four.yaml'), schema('four'));
  await page.locator('#browse-import').click();
  await page.setInputFiles('#import-folder', folder);
  await expect(page.locator('#import-summary')).toContainText('2 schema files');
  await page.locator('#import-go').click();
  await expect(row(page, 'three.yaml')).toHaveCount(1);
  await expect(row(page, 'sub/four.yaml')).toHaveCount(1);

  await page.locator('#browse-import').click();
  await page.setInputFiles('#import-files', { name: 'deflated.zip', mimeType: 'application/zip', buffer: deflatedZip([{ path: 'packed/five.yaml', text: schema('five') }]) });
  await expect(page.locator('#import-summary')).toContainText('1 schema file');
  await page.locator('#import-go').click();
  await expect(row(page, 'packed/five.yaml')).toHaveCount(1);
});

test('a file that is not a zip, with the name of one, is an error in the dialog and imports nothing', async ({ page }) => {
  await ready(page);
  await openLibrary(page);
  await page.locator('#browse-import').click();
  await page.setInputFiles('#import-files', { name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('this is not a zip file at all, but long enough') });
  await expect(page.locator('#import-error')).toContainText('not a zip');
  await expect(page.locator('#import-go')).toBeDisabled();
});
