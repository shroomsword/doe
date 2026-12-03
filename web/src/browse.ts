// The types that are available: those of the schemas that are open, of the type
// library of this machine (with `doe --ide`), of doe's own library and of the
// Kaitai Struct gallery,
// in one list with a filter. The list is made here without the page, and
// `TypeBrowser` shows it in a dialog.

import type { HighlightStyle } from '@codemirror/language';
import type { GalleryFormat } from './detect.js';
import type { DetectWhy, Magic } from './doe.js';
import { drawHighlighted, highlightStyle } from './highlight.js';
import { LIBRARY_FOLDER, type LibraryFile, schemaId } from './library.js';
import type { LocalType } from './local.js';
import type { Row } from './schemas.js';
import type { ThemeInfo } from './theme.js';

export type Source = 'open' | 'browser' | 'library' | 'bundled' | 'gallery';

/** What each source is called in the list and in the filter. */
export const SOURCE_NAMES: Record<Source, string> = {
  open: 'Editor',
  browser: 'Browser',
  library: 'System',
  bundled: 'doe',
  gallery: 'Kaitai',
};

/** The sources, in the order of the filter. */
export const SOURCES: readonly Source[] = ['open', 'browser', 'library', 'bundled', 'gallery'];

/** One type that can be used. */
export interface Entry {
  source: Source;
  /** The name to parse with, or the id of the format. */
  id: string;
  /** The file it is in. */
  path: string;
  /** The first line of its doc, or the title of the format. */
  doc: string | null;
  /** What it starts with, so that detection tries it on a file that starts with that; null until it is known. */
  magic: Magic[] | null;
  /** Other starts of a file of the type, and how many things it checks (see `DetectSource`). */
  alternatives?: Magic[][];
  checks?: number;
  informative?: boolean;
  /** What it is called, in lower case: its id, the name of its file and its extensions. */
  names: string[];
  /** Why its schema could not be compiled, once that is known. */
  compileError: string | null;
  /** `real`: tried on a file written by its own tool; `crafted`: on a file built by hand. */
  verified: 'real' | 'crafted' | null;
  /** Whether it is the type that is in use. */
  current: boolean;
  /** An error that stops it being chosen, for an open schema that does not read. */
  error: string | null;
  /** For a type of the browser library: the built-in types (as the list shows their paths) that it has the id of, and so hides. */
  hides?: { path: string; source: Source }[];
  /** For a built-in type: the type of the browser library that hides it, as the list shows its path. */
  hiddenBy?: string;
}

/** The types of the open schemas. `parseType` is the one chosen to parse with, null for the schema's own. */
export function openEntries(rows: readonly Row[], parseType: string | null): Entry[] {
  const out: Entry[] = [];
  for (const row of rows) {
    const own = row.main ? row.id : null;
    for (const type of row.types) {
      out.push({
        source: 'open',
        id: type,
        path: row.path,
        doc: null,
        magic: null,
        names: [type.toLowerCase()],
        compileError: null,
        verified: null,
        current: parseType === null ? row.main && type === own : parseType === type,
        error: row.error ? row.error.message : null,
      });
    }
  }
  return out;
}

/** The types of the library kept in the browser. `currentPath` is the file of the main schema when it came from there. */
export function browserEntries(files: readonly LibraryFile[], currentPath: string | null): Entry[] {
  return files.map((file) => {
    const base = file.path.split('/').pop() ?? file.path;
    const doc = /^doc:[ \t]*(?![|>])(.+)$/m.exec(file.text)?.[1] ?? /^doc:[ \t]*[|>][-+]?[ \t]*\n[ \t]+(\S.*)$/m.exec(file.text)?.[1] ?? null;
    const id = schemaId(file.text) ?? base.replace(/\.(ya?ml|ksy)$/i, '');
    return {
      source: 'browser',
      id,
      path: file.path,
      doc: firstLine(doc),
      // detection does not use the types of the browser library yet, so there is no signature to read
      magic: [],
      names: [id.toLowerCase(), base.toLowerCase()],
      compileError: null,
      verified: null,
      current: currentPath === file.path,
      error: null,
    };
  });
}

/** Mark the built-in types that a type of the browser library has the id of: the browser type wins, and both say so. */
export function markShadows(entries: Entry[]): Entry[] {
  const builtIn = entries.filter((e) => e.source === 'library' || e.source === 'bundled' || e.source === 'gallery');
  for (const own of entries.filter((e) => e.source === 'browser')) {
    const hidden = builtIn.filter((e) => e.id === own.id);
    if (hidden.length > 0) own.hides = hidden.map((e) => ({ path: shownPath(e), source: e.source }));
    for (const e of hidden) e.hiddenBy = shownPath(own);
  }
  return entries;
}

/** The sentence that the list opens with when types of the browser library hide built-in ones; empty when none do. */
export function shadowSummary(entries: readonly Entry[]): string {
  const hiding = entries.filter((e) => e.source === 'browser' && e.hides && e.hides.length > 0);
  if (hiding.length === 0) return '';
  const each = hiding.map((e) => `${e.id} hides ${(e.hides ?? []).map((hidden) => `${hidden.path} (${SOURCE_NAMES[hidden.source]})`).join(', ')}`);
  return `${hiding.length} browser type${hiding.length === 1 ? '' : 's'} hide${hiding.length === 1 ? 's' : ''} built-in types: ${each.join('; ')}.`;
}

/** The types of the library of this machine. */
export function libraryEntries(types: readonly LocalType[]): Entry[] {
  return types.map((type) => ({
    source: 'library',
    id: type.id,
    path: type.path,
    doc: firstLine(type.doc),
    magic: null,
    names: [type.id.toLowerCase()],
    compileError: null,
    verified: null,
    current: false,
    error: null,
  }));
}

/** The formats of the gallery and of doe's own library, which the page serves. `currentPath` is the file of the main schema, to mark the format in use. */
export function galleryEntries(formats: readonly GalleryFormat[], currentPath: string | null): Entry[] {
  return formats.map((format) => ({
    source: format.bundled ? 'bundled' : 'gallery',
    id: format.id,
    path: format.path,
    doc: format.title,
    magic: format.magic ?? [],
    alternatives: format.alternatives ?? [],
    checks: format.checks ?? 0,
    informative: format.informative ?? false,
    names: format.names ?? [format.id.toLowerCase()],
    compileError: null,
    verified: format.verified ?? null,
    current: currentPath === format.path,
    error: null,
  }));
}

/** Whether the entry starts with something that can be checked; null while that is not known. */
export function hasSignature(entry: Entry): boolean | null {
  return entry.magic === null ? null : entry.magic.length > 0;
}

/** A few words for why an entry is where the ranking puts it. */
export const WHY: Record<DetectWhy, string> = {
  signatureandname: 'the signature and the name fit',
  signature: 'the file starts with its signature',
  name: 'the name of the file fits',
  remaining: 'no signature to check',
};

/** What the ranking made of the entries: those that can be the type of the file, in the order to try them. */
export interface Ranking {
  order: { index: number; why: DetectWhy }[];
  /** How many were left out because the file does not start with their signature. */
  excluded: number;
}

/** The first line of a doc that has any text. */
export function firstLine(doc: string | null | undefined): string | null {
  const line = (doc ?? '').split('\n').map((l) => l.trim()).find((l) => l !== '');
  return line ?? null;
}

/** The entries whose id, path or doc has every word of `text`, in any case. */
export function filterEntries(entries: readonly Entry[], text: string): Entry[] {
  const words = text.toLowerCase().split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) return [...entries];
  return entries.filter((entry) => {
    const haystack = `${entry.id} ${shownPath(entry)} ${entry.path} ${entry.doc ?? ''}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

const COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** The path an entry shows, which says where the type is from: `editor: ` for a schema in the editor, `browser/` and the path in the browser library, `system: ` and the last directory and file for the library of this machine, `library/…` for doe's own, the gallery's own directory and file. */
export function shownPath(entry: Entry): string {
  switch (entry.source) {
    case 'open':
      return `editor: ${entry.path === '' ? '(editor)' : entry.path}`;
    case 'browser':
      return `${LIBRARY_FOLDER}${entry.path}`;
    case 'library':
      return `system: ${entry.path.split(/[\\/]/).filter((part) => part !== '').slice(-2).join('/')}`;
    default:
      return entry.path;
  }
}

/** Alphabetical order of the types: by name, then by the path shown, then by the exact text, so the order is total. Case and accents do not matter, and a number in a name counts by its value. */
export function compareEntries(a: Entry, b: Entry): number {
  const exact = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
  return COLLATOR.compare(a.id, b.id) || COLLATOR.compare(shownPath(a), shownPath(b)) || exact(a.id, b.id) || exact(shownPath(a), shownPath(b));
}

/** The entries in the alphabetical order. */
export function sorted(entries: readonly Entry[]): Entry[] {
  return [...entries].sort(compareEntries);
}

export interface Handlers {
  /** Whether there is a file to rank the types by. */
  canRank(): boolean;
  /** Rank the entries by the opened file (their signatures are known by now), or null if that is not possible. */
  rank(entries: readonly Entry[]): Promise<Ranking | null>;
  /** The entry was chosen to parse with. */
  pick(entry: Entry): void;
  /** The text of the schema of the entry, for reading. */
  text(entry: Entry): Promise<string>;
  /** A type of the browser library was chosen to be edited. */
  edit?(entry: Entry): void;
  /** A type of the browser library was chosen to be renamed. */
  rename?(entry: Entry): void;
  /** A type of the browser library was chosen to be deleted. */
  remove?(entry: Entry): void;
  /** The whole library was asked to be exported as a zip. */
  exportAll?(): void;
  /** The types of the library that the list shows now were asked to be exported, as a zip or as single files. */
  exportShown?(entries: Entry[], as: 'zip' | 'files'): void;
  /** An import into the library was asked for. */
  importTypes?(): void;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** The dialog with the list. */
export class TypeBrowser {
  private entries: Entry[] = [];
  private ranking: Ranking | null = null;
  private readonly rankBox: HTMLInputElement;
  private readonly note: HTMLElement;
  private readonly filter: HTMLInputElement;
  private readonly count: HTMLElement;
  private readonly shadow: HTMLElement;
  private readonly libraryBar: HTMLElement;
  private readonly exportButton: HTMLButtonElement;
  private readonly exportMenu: HTMLElement;
  private readonly exportAllButton: HTMLButtonElement;
  private readonly exportShownButton: HTMLButtonElement;
  private readonly exportFilesButton: HTMLButtonElement;
  /** The types of the browser library that the list shows now (the filter by name and by source is applied). */
  private shownBrowser: Entry[] = [];
  private readonly sourceButton: HTMLButtonElement;
  private readonly sourceMenu: HTMLElement;
  /** The sources that are shown; every one at first. */
  private shown = new Set<Source>(SOURCES);
  private readonly list: HTMLElement;
  private readonly reader: HTMLElement;
  private readonly readerTitle: HTMLElement;
  private readonly readerText: HTMLElement;
  /** The text in the reader, to be drawn again when the theme changes; null while it shows a note. */
  private readerSource: string | null = null;
  private style: HighlightStyle | null = null;

  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly handlers: Handlers,
  ) {
    const find = <T extends HTMLElement>(selector: string): T => {
      const found = dialog.querySelector<T>(selector);
      if (!found) throw new Error(`the type browser has no ${selector}`);
      return found;
    };
    this.filter = find('#browse-filter');
    this.rankBox = find('#browse-rank');
    this.note = find('#browse-note');
    this.count = find('#browse-count');
    this.shadow = find('#browse-shadow');
    this.libraryBar = find('#browse-library');
    this.exportButton = find('#browse-export');
    this.exportMenu = find('#browse-export-menu');
    this.exportAllButton = find('#export-all');
    this.exportShownButton = find('#export-shown');
    this.exportFilesButton = find('#export-files');
    this.sourceButton = find('#browse-source-button');
    this.sourceMenu = find('#browse-sources');
    this.list = find('#browse-list');
    this.reader = find('#browse-reader');
    this.readerTitle = find('#browse-reader-title');
    this.readerText = find('#browse-reader-text');
    this.filter.addEventListener('input', () => this.render());
    this.sourceButton.addEventListener('click', () => this.toggleMenu());
    this.sourceMenu.addEventListener('change', (event) => this.chooseSource(event.target as HTMLInputElement));
    this.exportButton.addEventListener('click', () => this.toggleExport());
    this.exportAllButton.addEventListener('click', () => {
      this.closeExport();
      this.handlers.exportAll?.();
    });
    this.exportShownButton.addEventListener('click', () => {
      this.closeExport();
      this.handlers.exportShown?.(this.shownBrowser, 'zip');
    });
    this.exportFilesButton.addEventListener('click', () => {
      this.closeExport();
      this.handlers.exportShown?.(this.shownBrowser, 'files');
    });
    find('#browse-import').addEventListener('click', () => this.handlers.importTypes?.());
    // the menu closes with a click anywhere else, and with Esc (which then does not close the dialog)
    this.dialog.addEventListener('pointerdown', (event) => {
      if (!this.sourceMenu.hidden && !(event.target as Element).closest('#browse-source-button, #browse-sources')) this.closeMenu();
      if (!this.exportMenu.hidden && !(event.target as Element).closest('#browse-export, #browse-export-menu')) this.closeExport();
    });
    this.rankBox.addEventListener('change', () => void this.applyRanking());
    find('#browse-close').addEventListener('click', () => this.dialog.close());
    find('#browse-back').addEventListener('click', () => this.closeReader());
    // Esc leaves the text first, then the dialog
    this.dialog.addEventListener('cancel', (event) => {
      if (!this.sourceMenu.hidden || !this.exportMenu.hidden) {
        event.preventDefault();
        this.closeMenu();
        this.closeExport();
      } else if (!this.reader.hidden) {
        event.preventDefault();
        this.closeReader();
      }
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  /** Show the dialog with these entries. */
  open(entries: Entry[]): void {
    this.entries = entries;
    this.ranking = null;
    this.rankBox.checked = false;
    this.rankBox.disabled = !this.handlers.canRank();
    this.rankBox.title = this.rankBox.disabled ? 'open a file first: the types are ranked by what it starts with' : 'show first the types that can be the type of the opened file';
    this.closeReader();
    this.closeMenu();
    this.closeExport();
    this.render();
    if (!this.dialog.open) this.dialog.showModal();
    // the type in use is in view in a long list
    this.list.querySelector('li.current')?.scrollIntoView({ block: 'nearest' });
    this.filter.focus();
    this.filter.select();
  }

  close(): void {
    if (this.dialog.open) this.dialog.close();
  }

  /** The entries again, with what has been found out about them since (their signatures). */
  refresh(entries: Entry[]): void {
    this.entries = entries;
    if (this.rankBox.checked) void this.applyRanking();
    else this.render();
  }

  private async applyRanking(): Promise<void> {
    if (!this.rankBox.checked) {
      this.ranking = null;
      this.render();
      return;
    }
    const entries = this.entries;
    // the ranking waits until every signature is known; it is made again when the next one comes
    if (entries.some((e) => e.magic === null)) {
      this.ranking = null;
      this.render();
      return;
    }
    this.note.textContent = 'ranking…';
    const ranking = await this.handlers.rank(entries);
    if (!this.rankBox.checked) return;
    this.ranking = ranking;
    this.render();
  }

  private toggleMenu(): void {
    this.sourceMenu.hidden = !this.sourceMenu.hidden;
    this.sourceButton.setAttribute('aria-expanded', String(!this.sourceMenu.hidden));
  }

  private toggleExport(): void {
    this.exportMenu.hidden = !this.exportMenu.hidden;
    this.exportButton.setAttribute('aria-expanded', String(!this.exportMenu.hidden));
  }

  private closeExport(): void {
    this.exportMenu.hidden = true;
    this.exportButton.setAttribute('aria-expanded', 'false');
  }

  private closeMenu(): void {
    this.sourceMenu.hidden = true;
    this.sourceButton.setAttribute('aria-expanded', 'false');
  }

  /** A box of the menu was changed: one source, or all of them. */
  private chooseSource(box: HTMLInputElement): void {
    const source = box.dataset.source;
    if (source === undefined) return;
    if (source === 'all') this.shown = new Set(box.checked ? SOURCES : []);
    else if (box.checked) this.shown.add(source as Source);
    else this.shown.delete(source as Source);
    this.render();
  }

  /** The menu: a box for each source, with how many types it has now, and one for all of them. */
  private drawMenu(entries: readonly Entry[]): void {
    const present = SOURCES.filter((source) => this.entries.some((e) => e.source === source));
    const box = (source: string, label: string, checked: boolean, count: number | null): HTMLElement => {
      const row = make('label');
      const input = make('input');
      input.type = 'checkbox';
      input.dataset.source = source;
      input.checked = checked;
      row.append(input, make('span', label), ...(count === null ? [] : [make('span', String(count), 'browse-source-count')]));
      return row;
    };
    const all = present.every((source) => this.shown.has(source));
    this.sourceMenu.replaceChildren(
      box('all', 'All sources', all, entries.length),
      ...present.map((source) => box(source, SOURCE_NAMES[source], this.shown.has(source), entries.filter((e) => e.source === source).length)),
    );
    this.sourceButton.classList.toggle('active', !all);
    this.sourceButton.title = all ? 'Filter the types by source' : `Filter the types by source (now: ${present.filter((s) => this.shown.has(s)).map((s) => SOURCE_NAMES[s]).join(', ') || 'none'})`;
  }

  private closeReader(): void {
    this.reader.hidden = true;
    this.list.hidden = false;
    this.filter.disabled = false;
    this.filter.focus();
  }

  private render(): void {
    const ranked = this.ranking;
    const unknown = this.entries.filter((e) => e.magic === null).length;
    this.note.textContent = '';
    if (this.rankBox.checked && !ranked) this.note.textContent = unknown > 0 ? `reading the signatures: ${this.entries.length - unknown} of ${this.entries.length}…` : 'ranking…';
    else if (unknown > 0) this.note.textContent = `reading the signatures: ${this.entries.length - unknown} of ${this.entries.length}…`;
    const source = ranked ? ranked.order.map((o) => this.entries[o.index]).filter((e): e is Entry => e !== undefined) : this.entries;
    const named = filterEntries(source, this.filter.value);
    this.drawMenu(named);
    const kept = named.filter((entry) => this.shown.has(entry.source));
    this.count.textContent = `${kept.length} of ${this.entries.length}`;
    this.shadow.textContent = shadowSummary(this.entries);
    // the tools of the library are there when the Browser source is shown
    this.shownBrowser = kept.filter((entry) => entry.source === 'browser');
    this.libraryBar.hidden = !this.shown.has('browser');
    this.exportAllButton.disabled = !this.entries.some((entry) => entry.source === 'browser');
    this.exportShownButton.disabled = this.shownBrowser.length === 0;
    this.exportFilesButton.disabled = this.shownBrowser.length === 0;
    this.list.replaceChildren();
    if (ranked) {
      this.note.textContent = `ranked by the opened file; ${ranked.excluded} left out because it does not start with their signature, ${this.entries.length - ranked.order.length - ranked.excluded} more because their name does not fit`;
      if (kept.length > 0) {
        const items = make('ul');
        for (const entry of kept) {
          const why = ranked.order.find((o) => this.entries[o.index] === entry)?.why;
          items.append(this.item(entry, why ? WHY[why] : null));
        }
        const section = make('section');
        section.append(make('h4', `Ranked · ${kept.length}`), items);
        this.list.append(section);
        return;
      }
    }
    if (kept.length === 0) {
      this.list.append(make('p', this.entries.length === 0 ? 'There are no types to list.' : 'No type matches the filter.', 'browse-empty'));
      return;
    }
    const items = make('ul');
    for (const entry of sorted(kept)) items.append(this.item(entry, null));
    this.list.append(items);
  }

  private item(entry: Entry, why: string | null): HTMLElement {
    const item = make('li', undefined, entry.current ? 'current' : undefined);
    const head = make('div', undefined, 'browse-head');
    head.append(make('strong', entry.id));
    if (entry.current) head.append(make('span', ' in use', 'browse-tag'));
    if (entry.source === 'browser') head.append(make('span', 'browser', 'browse-chip browser'));
    if (entry.hides && entry.hides.length > 0) head.append(make('span', `hides ${entry.hides.map((h) => h.path).join(', ')}`, 'browse-chip hides'));
    if (entry.hiddenBy) head.append(make('span', `hidden by ${entry.hiddenBy}`, 'browse-chip hidden'));
    if (hasSignature(entry) === true) head.append(make('span', ' signature', 'browse-tag'));
    if (entry.verified) {
      const mark = make('span', entry.verified === 'real' ? ' ✓' : ' ○', 'browse-tag');
      mark.title = entry.verified === 'real' ? 'tried on a file written by the tool that makes the format' : 'tried on a valid file built by hand';
      head.append(mark);
    }
    item.append(head);
    item.append(make('div', shownPath(entry), 'browse-path'));
    if (why) item.append(make('div', why, 'browse-why'));
    if (entry.doc) item.append(make('div', entry.doc, 'browse-doc'));
    if (entry.compileError) item.append(make('div', `✗ ${entry.compileError}`, 'browse-error'));
    if (entry.error) item.append(make('div', `✗ ${entry.error}`, 'browse-error'));
    const buttons = make('div', undefined, 'browse-buttons');
    const use = make('button', 'Use', undefined);
    use.type = 'button';
    use.disabled = entry.error !== null;
    use.title = entry.error ? 'the schema does not read' : `parse with ${entry.id}`;
    use.addEventListener('click', () => {
      this.dialog.close();
      this.handlers.pick(entry);
    });
    const view = make('button', 'View', undefined);
    view.type = 'button';
    view.title = 'read the schema (read-only)';
    view.addEventListener('click', () => void this.view(entry));
    buttons.append(use, view);
    if (entry.source === 'browser') {
      const action = (text: string, title: string, run: ((entry: Entry) => void) | undefined): HTMLButtonElement => {
        const button = make('button', text);
        button.type = 'button';
        button.title = title;
        button.addEventListener('click', () => {
          if (!run) return;
          run(entry);
        });
        return button;
      };
      buttons.append(
        action('Edit', 'open the type in the editor, to change it and save it again', (e) => {
          this.dialog.close();
          this.handlers.edit?.(e);
        }),
        action('Rename', 'give the type another name in the library', (e) => this.handlers.rename?.(e)),
        action('Delete', 'take the type out of the library', (e) => this.handlers.remove?.(e)),
      );
    }
    item.append(buttons);
    return item;
  }

  private async view(entry: Entry): Promise<void> {
    this.readerTitle.textContent = entry.path;
    this.readerSource = null;
    this.readerText.textContent = 'reading…';
    this.reader.hidden = false;
    this.list.hidden = true;
    this.filter.disabled = true;
    try {
      this.show(await this.handlers.text(entry));
    } catch (error) {
      this.readerSource = null;
      this.readerText.textContent = `could not read it: ${String(error)}`;
    }
  }

  /** Put the text of a schema in the reader, with the colours of the theme in use. */
  private show(text: string): void {
    this.readerSource = text;
    if (this.style) drawHighlighted(this.readerText, text, this.style);
    else this.readerText.textContent = text;
  }

  /** Draw the text in the colours of a theme, now and the next time it is shown. */
  setTheme(theme: ThemeInfo): void {
    this.style = highlightStyle(theme);
    if (this.readerSource !== null) drawHighlighted(this.readerText, this.readerSource, this.style);
  }
}
