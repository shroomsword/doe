// The page loads the WebAssembly module, and the module answers a schema and a
// binary with the tree and the diagnostics, in a real browser.

import { expect, test } from '@playwright/test';
import type { DoeClient } from '../src/client.js';

const SCHEMA = `meta:
  id: pairs
seq:
  - id: count
    type: u1
  - id: values
    type: u2le
    repeat: expr
    repeat-expr: count
`;

declare global {
  interface Window {
    doe?: DoeClient & { ready: true };
    doeApp?: import('../src/app.js').App;
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.doe?.ready === true);
});

/** Whether box `a` comes before box `b` in reading order: to its left, or on a row above (a title bar wraps). */
function before(a: { x: number; y: number; width: number; height: number } | null, b: { x: number; y: number; width: number; height: number } | null): boolean {
  if (!a || !b) return false;
  return a.y + a.height <= b.y + 1 || a.x + a.width <= b.x + 1;
}

test('the module is loaded, and a first visit has nothing in the editor and no error', async ({ page }) => {
  await expect(page.locator('#version')).not.toBeEmpty();
  await expect(page.locator('.cm-editor')).toBeVisible();
  await expect(page.locator('.cm-content')).toHaveText('');
  await expect(page.locator('#status')).toContainText('no file opened');
  await expect(page.locator('#status')).toContainText('type a schema');
  await expect(page.locator('#parsed-as')).toHaveText('');
  await expect(page.locator('.problems .problem')).toHaveCount(0);
  await expect(page.locator('#save')).toBeDisabled();
  await expect(page.locator('#example')).toHaveCount(0);
});

test('a file opened with no schema is shown as bytes, with nothing to say against it', async ({ page }) => {
  await page.setInputFiles('#open-input', { name: 'x.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('DOE-bytes') });
  await expect(page.locator('#status')).toContainText('x.bin, 9 bytes');
  await expect(page.locator('.hex-row').first()).toContainText('444f45');
  await expect(page.locator('.problems .problem')).toHaveCount(0);
  // and a schema typed afterwards is run on it
  await page.locator('.cm-content').click();
  await page.keyboard.insertText('meta:\n  id: shown\nseq:\n  - id: magic\n    contents: "DOE"\n');
  await expect(page.locator('#status')).toContainText('parsed as shown', { timeout: 10_000 });
});

test('a GitHub icon at the top links to the project and opens in a new tab', async ({ page }) => {
  const link = page.locator('header a#github');
  await expect(link).toHaveAttribute('href', 'https://github.com/shroomsword/doe');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await expect(page.getByRole('link', { name: 'doe on GitHub' })).toBeVisible();
  await expect(link.locator('svg')).toBeVisible();
});

test('a hosted page has no types of a machine and no file to use', async ({ page }) => {
  await expect(page.locator('#types-box')).toBeHidden();
  await expect(page.locator('#use-input')).toBeHidden();
});

test('parse gives the value and the ranges of its parts', async ({ page }) => {
  const answer = await page.evaluate(
    ([schema]) => {
      window.doe!.setInput(new Uint8Array([2, 1, 0, 2, 0]));
      return window.doe!.parse({ schema: schema! });
    },
    [SCHEMA],
  );
  expect(answer.ok).toBe(true);
  expect(answer.value).toMatchObject({ count: 2, values: [1, 2] });
  expect(answer.trace?.name).toBe('pairs');
  expect(answer.trace?.start).toBe(0);
  expect(answer.trace?.end).toBe(40);
  const values = answer.trace?.children.find((child) => child.name === 'values');
  expect(values?.children.map((child) => [child.start, child.end])).toEqual([
    [8, 24],
    [24, 40],
  ]);
});

test('a schema with a mistake has a diagnostic with a position', async ({ page }) => {
  const answer = await page.evaluate(() =>
    window.doe!.check({ schema: 'id: t\nseq:\n  - id: a\n    type: nope\n' }),
  );
  expect(answer.ok).toBe(false);
  expect(answer.diagnostics[0]?.position).toMatchObject({ line: 4, column: 11 });
});

test('a parse that fails keeps what was read and marks where', async ({ page }) => {
  const answer = await page.evaluate(
    ([schema]) => {
      window.doe!.setInput(new Uint8Array([3, 1, 0]));
      return window.doe!.parse({ schema: schema! });
    },
    [SCHEMA],
  );
  expect(answer.ok).toBe(false);
  expect(answer.error?.kind).toBe('parse');
  expect(answer.value).toMatchObject({ count: 3 });
});

test('the buttons of the title bars of the Schema and Parsed panes are icons, with the words as their names and tooltips', async ({ page }) => {
  for (const id of ['build-toggle', 'open-schema', 'add-files', 'browse', 'open-input', 'detect']) {
    const control = page.locator(`#${id}`);
    const button = control.locator('xpath=self::button | ancestor::label[contains(@class, "button")]');
    await expect(button.locator('svg')).toHaveCount(1);
    // no words are shown, and the button has a name and a tooltip
    expect(await button.evaluate((el) => [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? '').join('').trim())).toBe('');
    expect(await button.getAttribute('aria-label')).toBeTruthy();
    expect(await button.getAttribute('title')).toBeTruthy();
  }
  // auto is a toggle with the letter A, and its input is what is clicked
  await expect(page.locator('#detect-auto-box')).toHaveText('A');
  await expect(page.locator('#detect-auto')).toHaveAttribute('aria-label', 'Detect automatically');
});

test('the buttons of the schema are in the title bar of the Schema pane, and say what they do', async ({ page }) => {
  const button = (id: string) => page.locator(`label.button:has(#${id})`);
  await expect(button('open-schema')).toHaveAttribute('aria-label', 'Open a schema file');
  await expect(button('open-schema')).toHaveAttribute('title', /replacing its text.*Imports that were added stay/);
  await expect(button('add-files')).toHaveAttribute('aria-label', 'Add imports');
  await expect(button('add-files')).toHaveAttribute('title', /main schema is not changed/);
  await expect(button('open-input')).toHaveAttribute('aria-label', 'Open the file to parse');
  await expect(button('open-input')).toHaveAttribute('title', /never uploaded/);
});

test('the buttons Open, Add imports and Browse are at the right end of the Schema pane\'s title bar, before its maximize and close buttons, not in the header', async ({ page }) => {
  const bar = page.locator('#pane-editor .pane-title');
  const heading = bar.locator('h2');
  const actions = bar.locator('.pane-actions');
  await expect(actions.locator('#open-schema')).toHaveCount(1);
  await expect(actions.locator('#add-files')).toHaveCount(1);
  await expect(actions.locator('#browse')).toHaveAttribute('aria-label', 'Browse the types');
  await expect(page.locator('header #open-schema, header #add-files, header #browse')).toHaveCount(0);
  // in that order, to the right of the heading, ending at the right edge of the bar
  const boxes = await Promise.all(['label.button:has(#open-schema)', 'label.button:has(#add-files)', '#browse'].map((s) => actions.locator(s).boundingBox()));
  expect(before(boxes[0] ?? null, boxes[1] ?? null)).toBe(true);
  expect(before(boxes[1] ?? null, boxes[2] ?? null)).toBe(true);
  expect(before(await heading.boundingBox(), boxes[0] ?? null)).toBe(true);
  // the last one ends at the right end of the bar
  // the last one ends at the right end of the bar, where only the buttons that maximize and close the pane come after it
  const barBox = await bar.boundingBox();
  const last = boxes[2];
  const maximizeBox = await bar.locator('.pane-maximize').boundingBox();
  const closeBox = await bar.locator('.pane-close').boundingBox();
  expect((last?.x ?? 0) + (last?.width ?? 0)).toBeGreaterThan((barBox?.x ?? 0) + (barBox?.width ?? 0) - (maximizeBox?.width ?? 0) - (closeBox?.width ?? 0) - 40);
  expect(before(last ?? null, maximizeBox)).toBe(true);
});

test('the title bars wrap on a narrow screen and the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 700 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.locator('#browse')).toBeVisible();
});

test('Open, Detect and auto are in the title bar of the Parsed pane, and the detection report is in the Status pane', async ({ page }) => {
  const bar = page.locator('#pane-tree .pane-title');
  const actions = bar.locator('.pane-actions');
  await expect(actions.locator('#open-input')).toHaveCount(1);
  await expect(actions.locator('#detect')).toHaveAttribute('aria-label', 'Detect');
  await expect(actions.locator('#detect-auto')).toHaveCount(1);
  await expect(page.locator('header #open-input, header #detect, header #detect-auto, header #detect-report')).toHaveCount(0);
  // in that order, to the right of the heading
  const [open, detect, auto] = await Promise.all(['label.button:has(#open-input)', '#detect', '#detect-auto-box'].map((s) => actions.locator(s).boundingBox()));
  expect(before(open ?? null, detect ?? null)).toBe(true);
  expect(before(detect ?? null, auto ?? null)).toBe(true);
  expect(before(await bar.locator('h2').boundingBox(), open ?? null)).toBe(true);
  // the report is in the Status pane, under the status line (it is shown by the tests of detection)
  await expect(page.locator('#pane-status #detect-report')).toHaveCount(1);
  await expect(page.locator('#pane-tree #detect-report')).toHaveCount(0);
});

test('the radix button is the last tool at the right end of the Parsed pane\'s title bar, before the maximize and close buttons, with the button of the field just before it', async ({ page }) => {
  const bar = page.locator('#pane-tree .pane-title');
  await expect(bar.locator('#radix')).toHaveCount(1);
  await expect(bar.locator('#field-radix')).toHaveCount(1);
  await expect(page.locator('#pane-tree .pane-tools')).toHaveCount(0);
  // This field is for an integer that is selected: before that it is not shown
  await expect(bar.locator('#field-radix')).toBeHidden();
  // Integers ends the tools, at the right end of the bar, where only the buttons that maximize and close the pane come after it
  const radix = await bar.locator('#radix').boundingBox();
  const barBox = await bar.boundingBox();
  const closeBox = await bar.locator('.pane-close').boundingBox();
  const maximizeBox = await bar.locator('.pane-maximize').boundingBox();
  expect((radix?.x ?? 0) + (radix?.width ?? 0)).toBeGreaterThan((barBox?.x ?? 0) + (barBox?.width ?? 0) - (closeBox?.width ?? 0) - (maximizeBox?.width ?? 0) - 40);
  expect(before(radix, maximizeBox)).toBe(true);
  expect(before(maximizeBox, closeBox)).toBe(true);
  expect(before(await bar.locator('#detect-auto-box').boundingBox(), radix)).toBe(true);
});

test('the Status pane has the status line and the problems, and says nothing about there being none', async ({ page }) => {
  const pane = page.locator('#pane-status');
  await expect(pane.locator('h2')).toHaveText('Status');
  await expect(page.locator('#pane-problems, #h-problems')).toHaveCount(0);
  // the status line is in the pane, and not in the header
  await expect(pane.locator('#status')).toHaveCount(1);
  await expect(page.locator('header #status, header #cancel')).toHaveCount(0);
  await expect(pane.locator('#cancel')).toHaveCount(1);
  // with nothing wrong the pane has the status only
  await expect(page.locator('body')).not.toContainText('No problems');
  await expect(page.locator('#problems .problem')).toHaveCount(0);
  await expect(page.locator('#problems')).toBeHidden();
  // a mistake is listed under the status
  await page.locator('.cm-content').click();
  await page.keyboard.insertText('meta:\n  id: broken\nseq:\n  - id: a\n    type: nope\n');
  await expect(pane.locator('.problem')).toContainText('nope', { timeout: 10_000 });
  await expect(pane.locator('#status')).not.toBeEmpty();
  // and fixing it takes the list away again
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('meta:\n  id: ok\nseq:\n  - id: a\n    type: u1\n');
  await expect(page.locator('#problems .problem')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator('body')).not.toContainText('No problems');
});

test('text that is not valid in its encoding is shown, marked in the tree and listed in the Status pane, and the parse goes on', async ({ page }) => {
  await page.locator('.cm-content').click();
  await page.keyboard.insertText('meta:\n  id: texty\nseq:\n  - id: name\n    type: str\n    size: 4\n    encoding: utf-8\n  - id: tail\n    type: u1\n  - id: note\n    type: str\n    size: 3\n    encoding: ascii\n');
  await page.setInputFiles('#open-input', { name: 'bad.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0x61, 0x62, 0xff, 0x64, 7, 0x78, 0xe9, 0x7a]) });
  await expect(page.locator('#status')).toContainText('parsed as texty', { timeout: 10_000 });
  // the fields after the string were read, and the text has a replacement character
  await expect(page.locator('.tree-row', { has: page.locator('.name', { hasText: /^tail$/ }) })).toContainText('7');
  const name = page.locator('.tree-row.invalid', { has: page.locator('.name', { hasText: /^name$/ }) });
  await expect(name).toContainText('ab�d');
  await expect(name.locator('.flag')).toHaveText('not valid text');
  await expect(name.locator('.flag')).toHaveAttribute('title', /not valid UTF-8 at byte 2/);
  await expect(page.locator('.tree-row.invalid')).toHaveCount(2);
  // both are in the Status pane, as problems of kind text, and a click selects the field
  const problems = page.locator('#pane-status .problem');
  await expect(problems).toHaveCount(2);
  await expect(problems.first().locator('.kind')).toHaveText('text');
  await expect(problems.nth(1)).toContainText('texty.note');
  await problems.nth(1).click();
  await expect(page.locator('.tree-row.selected')).toContainText('note');
});

test('the page has an icon: the SVG, the .ico and the touch icon are linked and served, and loading it fails no request', async ({ page }) => {
  const failed: string[] = [];
  // the page asks the server whether it is `doe --ide` (api/local): a hosted page answers 404, which is its answer
  const ours = (url: string): boolean => !url.includes('/api/') && !url.includes('raw.githubusercontent.com');
  page.on('requestfailed', (request) => {
    if (ours(request.url())) failed.push(`${request.url()} ${request.failure()?.errorText ?? ''}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && ours(response.url())) failed.push(`${response.url()} ${response.status()}`);
  });
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
  const links = await page.locator('link[rel~="icon"], link[rel="apple-touch-icon"]').evaluateAll((nodes) => nodes.map((n) => ({ rel: n.getAttribute('rel'), href: (n as HTMLLinkElement).href, type: n.getAttribute('type') })));
  expect(links.map((l) => [l.rel, new URL(l.href).pathname])).toEqual([
    ['icon', '/favicon.svg'],
    ['icon', '/favicon.ico'],
    ['apple-touch-icon', '/apple-touch-icon.png'],
  ]);
  const types: Record<string, string> = { '/favicon.svg': 'image/svg+xml', '/favicon.ico': 'image/x-icon', '/apple-touch-icon.png': 'image/png', '/logo.svg': 'image/svg+xml' };
  for (const [path, type] of Object.entries(types)) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toContain(type);
    const body = await response.body();
    expect(body.length, path).toBeGreaterThan(100);
    if (path === '/favicon.svg') {
      // small, with no script and no reference to anything outside it
      const text = body.toString('utf8');
      expect(text.length).toBeLessThan(2048);
      expect(text).not.toMatch(/<script|xlink:href|href="http|url\(|@import/i);
    }
    if (path === '/logo.svg') {
      // the logo: small, no script, no reference to anything outside it
      const text = body.toString('utf8');
      expect(text.length).toBeLessThan(8192);
      expect(text).not.toMatch(/<script|xlink:href|href="http|url\(|@import|<image/i);
    }
    if (path === '/favicon.ico') expect([...body.subarray(0, 4)]).toEqual([0, 0, 1, 0]);
    if (path === '/apple-touch-icon.png') expect([...body.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  }
  expect(failed).toEqual([]);
});

test('the logo is in the header in front of the name, and it is drawn', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
  const logo = page.locator('header h1 img.logo');
  await expect(logo).toBeVisible();
  // an image with no text of its own: the name next to it says what it is
  await expect(logo).toHaveAttribute('alt', '');
  const natural = await logo.evaluate((img) => (img as HTMLImageElement).naturalWidth);
  expect(natural).toBeGreaterThan(0);
  const [mark, heading] = await Promise.all([logo.boundingBox(), page.locator('header h1').boundingBox()]);
  expect(mark!.width).toBeGreaterThanOrEqual(24);
  expect(mark!.x).toBeLessThanOrEqual(heading!.x + 2);
  await expect(page.locator('header h1')).toContainText('doe');
});
