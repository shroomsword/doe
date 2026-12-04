// The help: the web IDE and schema sections of the README, in a dialog.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { SECTIONS, buildHelp } from '../help.mjs';

const readme = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'README.md'), 'utf8');

test('the build makes the help from every listed section of the README, and fails when one is missing', () => {
  const { headings } = buildHelp(readme);
  for (const title of SECTIONS) {
    expect(headings.some((heading) => heading.level === 2 && heading.text === title), title).toBe(true);
  }
  // only those sections: no other `##`
  expect(headings.filter((heading) => heading.level === 2).map((heading) => heading.text)).toEqual(SECTIONS);
  expect(headings.some((heading) => heading.text === 'CLI reference')).toBe(false);
  expect(() => buildHelp(readme, [...SECTIONS, 'No such section'])).toThrow(/No such section/);
  expect(() => buildHelp(readme.replace('## Web IDE', '## The IDE'))).toThrow(/Web IDE/);
});

test('links to sections that are left out are text, and links elsewhere open in a new tab', () => {
  const { html } = buildHelp('## A\n\nSee [the CLI](#cli-reference), [here](#a), [site](https://example.org/x) and [file](types/README.md).\n', ['A']);
  expect(html).not.toContain('href="#cli-reference"');
  expect(html).toContain('<span class="help-gone">the CLI</span>');
  expect(html).toContain('href="#help-a"');
  expect(html).toMatch(/href="https:\/\/example.org\/x"[^>]*target="_blank" rel="noopener noreferrer"/);
  expect(html).toContain('github.com/shroomsword/doe/blob/main/types/README.md');
});

const page_ = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');

test('the help says "the user", and names the controls as the page has them (the icons, with their names)', () => {
  const { html } = buildHelp(readme);
  const text = html.replace(/<[^>]*>/g, ' ');
  expect(text).not.toMatch(/\bthe person\b/i);
  // the old text of the buttons that are icons now: the one *Browse...* left is the button of the dialog that saves the parsed value
  expect(html.split('<em>Browse...</em>').length - 1).toBe(1);
  expect(html).toContain('<em>Browse...</em> chooses the folder');
  // each name that the legend of the icons uses is the name of a control of the page
  const names: [string, string][] = [
    ['New schema', 'New schema'],
    ['Build', 'Build'],
    ['Open a schema file', 'Open a schema file'],
    ['Add imports', 'Add imports'],
    ['Save to the browser library', 'Save to the browser library'],
    ['Browse', 'Browse the types'],
    ['Open the file to parse', 'Open the file to parse'],
    ['Detect', 'Detect'],
    ['Detect automatically', 'Detect automatically'],
    ['Save', 'Save'],
    ['Copy as…', 'Copy as…'],
    ['Compare with…', 'Compare with…'],
  ];
  for (const [name, label] of names) {
    expect(html, `the help names ${name}`).toContain(`<em>${name}</em>`);
    expect(page_, `the page has a control named ${label}`).toContain(`aria-label="${label}"`);
  }
});

test.describe('in the page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
  });

  test('the help closes with an X at the top right, and is wider, and its text spans the width', async ({ page }) => {
    await page.setViewportSize({ width: 1700, height: 900 });
    await page.locator('#help').click();
    const close = page.locator('#help-close');
    await expect(close).toHaveAttribute('aria-label', 'Close the help');
    await expect(close.locator('svg')).toHaveCount(1);
    expect(((await close.textContent()) ?? '').trim()).toBe('');
    const dialog = (await page.locator('#help-dialog').boundingBox())!;
    const button = (await close.boundingBox())!;
    // at the right end of the bar, and the dialog is 90 rem wide where the window has the room
    expect(dialog.width).toBeGreaterThan(1400);
    expect(button.x + button.width).toBeGreaterThan(dialog.x + dialog.width - 40);
    expect(button.y).toBeLessThan(dialog.y + 60);
    // the text uses the room: a paragraph is as wide as the column of text, up to the right edge of the dialog
    const paragraph = page.locator('#help-body .help-text > p').first();
    await expect(paragraph).toBeVisible();
    const box = (await paragraph.boundingBox())!;
    expect(box.width).toBeGreaterThan(1000);
    expect(box.x + box.width).toBeGreaterThan(dialog.x + dialog.width - 60);
    // and so are a list and a table, which were as wide as the text before
    const list = (await page.locator('#help-body .help-text > ul').first().boundingBox())!;
    expect(list.x + list.width).toBeGreaterThan(dialog.x + dialog.width - 60);
    await close.click();
    await expect(page.locator('#help-dialog')).toBeHidden();
  });

  test('the line length is the width of the dialog, and a button limits it to 80 characters, and the choice is kept', async ({ page }) => {
    await page.setViewportSize({ width: 1700, height: 900 });
    const widthOfParagraph = (): Promise<number> => page.locator('#help-body .help-text > p').first().evaluate((el) => el.getBoundingClientRect().width);
    await page.locator('#help').click();
    const limit = page.locator('#help-measure');
    await expect(limit).toHaveAttribute('aria-pressed', 'false');
    await expect(limit).toHaveAttribute('aria-label', 'Limit the line length');
    expect(await widthOfParagraph()).toBeGreaterThan(1000);
    await limit.click();
    await expect(limit).toHaveAttribute('aria-pressed', 'true');
    expect(await widthOfParagraph()).toBeLessThan(900);
    // the lists are limited too, and the tables are not
    const list = (await page.locator('#help-body .help-text > ul').first().boundingBox())!;
    expect(list.width).toBeLessThan(900);
    // kept in the browser
    await page.reload();
    await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
    await page.setViewportSize({ width: 1700, height: 900 });
    await page.locator('#help').click();
    await expect(page.locator('#help-measure')).toHaveAttribute('aria-pressed', 'true');
    expect(await widthOfParagraph()).toBeLessThan(900);
    await page.locator('#help-measure').click();
    await expect(page.locator('#help-measure')).toHaveAttribute('aria-pressed', 'false');
    expect(await widthOfParagraph()).toBeGreaterThan(1000);
  });

  test('the table of contents marks the section that is being read, and follows a jump to another', async ({ page }) => {
    await page.locator('#help').click();
    const current = page.locator('#help-body .help-toc a[aria-current="true"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText('Web IDE');
    await page.locator('#help-body .help-toc a', { hasText: /^Kaitai Struct compatibility$/ }).click();
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText('Kaitai Struct compatibility');
    // the marked entry is in view in the contents
    const inView = await current.evaluate((link) => {
      const toc = link.closest('.help-toc')!.getBoundingClientRect();
      const box = link.getBoundingClientRect();
      return box.top >= toc.top - 1 && box.bottom <= toc.bottom + 1;
    });
    expect(inView).toBe(true);
  });

  test('the examples in YAML are drawn with the syntax colours, and the other blocks as they were', async ({ page }) => {
    await page.locator('#help').click();
    const yaml = page.locator('#help-body pre > code.language-yaml').first();
    await expect(yaml).toBeVisible();
    await expect(yaml.locator('span[class]').first()).toBeAttached();
    // the text is the text of the example
    const text = await yaml.textContent();
    expect((text ?? '').length).toBeGreaterThan(10);
    await expect(page.locator('#help-body pre > code.language-sh span').first()).toHaveCount(0);
    // the colours follow the theme: another theme changes the colour of a token
    const colourOf = (): Promise<string> => yaml.locator('span[class]').first().evaluate((el) => getComputedStyle(el).color);
    const before = await colourOf();
    await page.locator('#help-close').click();
    await page.locator('#theme-button').click();
    await page.selectOption('#theme', 'dracula');
    await page.locator('#theme-close').click();
    await page.locator('#help').click();
    expect(await colourOf()).not.toBe(before);
  });

  test('? opens the help, and Close and Esc close it', async ({ page }) => {
    const help = page.getByRole('button', { name: 'Help' });
    await expect(page.locator('header #help')).toHaveCount(1);
    await help.click();
    await expect(page.locator('#help-dialog')).toBeVisible();
    await expect(page.locator('.help-text h2').first()).toHaveText('Web IDE');
    await page.locator('#help-close').click();
    await expect(page.locator('#help-dialog')).toBeHidden();
    await help.click();
    await expect(page.locator('#help-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-dialog')).toBeHidden();
  });

  test('/ searches the help: matches are marked and counted, Enter and Shift+Enter move, Esc closes the search before the dialog', async ({ page }) => {
    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.locator('.help-text')).toBeVisible();
    await page.keyboard.press('/');
    const box = page.getByRole('searchbox', { name: 'search in the help' });
    await expect(box).toBeFocused();
    // a "/" typed in the box is text
    await box.fill('');
    await page.keyboard.type('Kaitai');
    await expect(box).toHaveValue('Kaitai');
    const marks = page.locator('#help-body mark.help-hit');
    const total = await marks.count();
    expect(total).toBeGreaterThan(1);
    const count = page.locator('#help-dialog .pane-search-count');
    await expect(count).toHaveText(`1 of ${total}`);
    await expect(page.locator('#help-body mark.help-hit.current')).toHaveCount(1);
    await expect(marks.first()).toHaveClass(/current/);
    await page.keyboard.press('Enter');
    await expect(count).toHaveText(`2 of ${total}`);
    await expect(marks.nth(1)).toHaveClass(/current/);
    await expect(marks.nth(1)).toBeInViewport();
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.press('Shift+Enter');
    await expect(count).toHaveText(`${total} of ${total}`);
    // case does not matter, and a text that is not there says so
    await box.fill('KAITAI');
    await expect(count).toHaveText(`1 of ${total}`);
    await box.fill('zzzzqqqq');
    await expect(count).toHaveText('no match');
    await expect(marks).toHaveCount(0);
    await box.fill('Kaitai');
    // Esc closes the search and not the dialog; the marks go; the next Esc closes the dialog
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-dialog .pane-search')).toBeHidden();
    await expect(page.locator('#help-dialog')).toBeVisible();
    await expect(marks).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#help-dialog')).toBeHidden();
  });

  test('the contents list the headings of the included sections and only those; a click goes to the section', async ({ page }) => {
    await page.getByRole('button', { name: 'Help' }).click();
    const toc = page.locator('.help-toc a');
    await expect(toc.first()).toHaveText('Web IDE');
    const names = await toc.allTextContents();
    expect(names).toContain('Schema format');
    expect(names).toContain('Kaitai Struct compatibility');
    expect(names).not.toContain('CLI reference');
    expect(names).not.toContain('Installation');
    // the headings of the dialog all have an anchor, and the contents lead to them
    await page.locator('.help-toc a', { hasText: 'Kaitai Struct compatibility' }).first().click();
    await expect(page.locator('#help-kaitai-struct-compatibility')).toBeInViewport();
    // the page's address does not change
    expect(new URL(page.url()).hash).toBe('');
  });

  test('an internal link scrolls inside the dialog, a link to a left-out section is not a link, and external links open in a new tab', async ({ page }) => {
    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.locator('.help-text')).toBeVisible();
    const internal = page.locator('.help-text a[data-help]');
    expect(await internal.count()).toBeGreaterThan(0);
    const anchors = await page.locator('.help-text a[href^="#"]').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    for (const href of anchors) expect(await page.locator(`[id="${href.slice(1)}"]`).count(), href).toBe(1);
    // no link to a section of the README that is not in the help
    expect(await page.locator('.help-text a[href="#cli-reference"], .help-text a[href="#type-library"]').count()).toBe(0);
    const external = page.locator('.help-text a[href^="http"]');
    expect(await external.count()).toBeGreaterThan(0);
    for (const link of await external.all()) {
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    }
  });

  /** The one-word cells of the first column and the headings of every table of the help, and whether each is on one line. */
  const brokenWords = (page: import('@playwright/test').Page) =>
    page.evaluate(() => {
      const broken: string[] = [];
      for (const cell of document.querySelectorAll<HTMLElement>('.help-text table th, .help-text table td')) {
        const text = (cell.textContent ?? '').trim();
        if (text === '' || /\s/.test(text) || cell.children.length > 0) continue;
        const range = document.createRange();
        range.selectNodeContents(cell);
        if (range.getClientRects().length > 1) broken.push(text);
      }
      return broken;
    });

  for (const width of [1280, 800, 360]) {
    test(`narrow table columns keep room for their words: none is broken inside a word at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.getByRole('button', { name: 'Help' }).click();
      const gallery = page.locator('.help-table', { has: page.locator('th', { hasText: 'Directory' }) });
      await expect(gallery).toBeAttached();
      await gallery.scrollIntoViewIfNeeded();
      const first = gallery.locator('th').first();
      // the first column is as wide as its longest word, and the heading is on one line
      const widest = await gallery.evaluate((table) => {
        const column = [...table.querySelectorAll<HTMLElement>('tr')].map((row) => (row.firstElementChild as HTMLElement | null)?.getBoundingClientRect().width ?? 0);
        const longest = Math.max(...[...table.querySelectorAll('tr')].map((row) => ((row.firstElementChild?.textContent ?? '').trim().length)));
        return { min: Math.min(...column), longest };
      });
      // a character is about 7px or more: "Directory" and "executable" and "filesystem" need over 60px
      expect(widest.min).toBeGreaterThan(widest.longest * 5);
      expect((await first.boundingBox())!.height).toBeLessThan(40);
      expect(await brokenWords(page)).toEqual([]);
      // a long word in a cell does not make the dialog wider than the window
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  }

  test('code blocks scroll and tables scroll sideways, and the page does not on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.locator('.help-text pre').first()).toBeAttached();
    await expect(page.locator('.help-table').first()).toBeAttached();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const overflow = await page.locator('#help-body').evaluate((body) => body.scrollWidth - body.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
