// The page: the schema, the input, and what doe makes of them, in four panes
// that stay in step. Everything runs here, in the browser; nothing is sent
// anywhere.

import { CallEnded, DoeClient } from './client.js';
import type { CompareList, CompareResponse, Diagnostic, Docs, ExportFormat, ExportResponse, InspectResponse, LanguageResponse, ParseResponse, Request, SignatureResponse, TraceNode } from './doe.js';
import { SchemaEditor } from './editor.js';
import { Help } from './help.js';
import { type Action, type Needs, KEYS, byteQuery, findPattern, isField, keyName, keyOf } from './keys.js';
import { PaneSearch, type SearchHandler } from './search.js';
import { HexView, RemoteBytes } from './hex.js';
import { type LibrariesEvent, type LocalApi, type LocalType, detectLocal } from './local.js';
import { BuildMode } from './build.js';
import { schemaHelp } from './editor-help.js';
import { type Entry, type Ranking, SOURCE_NAMES, TypeBrowser, browserEntries, galleryEntries, libraryEntries, markShadows, openEntries } from './browse.js';
import { Alerts } from './alerts.js';
import { BrowserLibrary, type ImportPlan, type LibraryFile, applyImport, fileNameOf, planImport, schemaId, validName } from './library.js';
import { ZIP_LIMITS, makeZip, readZip } from './zip.js';
import { type Path, byteRange, checkSize, describeRange, findByte, findNode, nodeAt, pathName, pathOfProblem } from './model.js';
import { LogView } from './messages.js';
import { ProblemsView } from './problems.js';
import { type Origin, SchemaList, editable, isKnownType, listing, parsedAs } from './schemas.js';
import { type Work, codeOfHash, decodeWork, recall, remember } from './share.js';
import { CUSTOM, SYSTEM, THEMES, Themes } from './theme.js';
import { History, type Place, follow, startByte } from './pointers.js';
import { COPY_FORMATS, COPY_LIMIT, copyText, pathText, resolvePath } from './copyas.js';
import { Radixes, integerText, nextFieldRadix, nextRadix, radixInfo } from './radix.js';
import { BROWSER_BASE, type Attempt, type Deps, type GalleryFormat, describe, detectGallery, galleryOrigin, isBrowserPath, isBundled } from './detect.js';
import { type Layer, MAX_LAYERS, describeLayers, payloadName } from './layers.js';
import { GHOST_BASE, TreeView } from './tree.js';
import { type Layout, type Mode, type PaneName, type Sizes, PANE_NAMES, applyLayout, currentMode, defaultLayout, dockOf, isDefault, loadLayout, saveLayout, shown, shownMovable, swapped, withDock, withSizes, withVisible } from './layout.js';
import { type Movable, type Zone, ZONE_NAMES, dockTo, isMovable, zoneOf } from './dock.js';
import { Splitters } from './resize.js';
import { closeAllOnBackdropClick } from './dialogs.js';
import { PaneDrag, offered } from './drag.js';
import { buildByteKinds } from './kinds.js';
import { ALGORITHMS, FilesView, cycleAlgorithm } from './files.js';
import { highlightStyle } from './highlight.js';
import type { FsEntry, Listing } from './doe.js';
import { columnsError, loadColumns, parseColumns, saveColumns, DEFAULT_COLUMNS } from './columns.js';
import type { EditorSelection } from '@codemirror/state';
import { type BoxSelection, Positions, boxSelection, putBackSelection } from './keep.js';

/** How long the schema is left alone before it is checked again. */
const PAUSE_MS = 250;

/** The part of a file handle that saving uses (File System Access API, in the browsers that have it). */
interface SaveHandle {
  name: string;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}
/** The part of a directory handle that exporting the types as files uses. */
interface DirectoryHandle {
  getDirectoryHandle(name: string, options: { create: boolean }): Promise<DirectoryHandle>;
  getFileHandle(name: string, options: { create: boolean }): Promise<{ createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }> }>;
}
type WindowWithPicker = Window & {
  showSaveFilePicker?: (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<SaveHandle>;
  showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<DirectoryHandle>;
};

const SCHEMA_EXTENSIONS = ['.ksy', '.yaml', '.yml'];

/** The panes that the keys move between, in order. */
const PANES: readonly PaneName[] = PANE_NAMES;
/** What the panes are called, for the messages. */
const NAMES: Record<PaneName, string> = { schema: 'Schema', parsed: 'Parsed', bytes: 'Bytes', status: 'Status' };
const PANE_IDS: Record<PaneName, string> = { schema: 'pane-editor', parsed: 'pane-tree', bytes: 'pane-hex', status: 'pane-status' };

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`the page has no #${id}`);
  return found as T;
}

const isSchemaFile = (name: string): boolean => SCHEMA_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

export class App {
  readonly client: DoeClient;
  private generation = 0;
  private local: LocalApi | null = null;
  /** The file named on the command line, when it is the input: it stays on the machine of the server. */
  private serverInput: { name: string; size: number } | null = null;
  private abort: AbortController | null = null;
  private includePaths: string[] | undefined;
  /** The file that the remembered work was last used with, to say which one to open again. */
  private lastInputName: string | null = null;
  private readonly files = new Map<string, string>();
  /** The pop-up for an error or a warning that an action causes. */
  private readonly alerts: Alerts;
  /** Whether the run that is waiting for the pause is from typing in the editor (and not from an action), so that it does not pop up. */
  private typed = false;
  /** The types that are kept in this browser; null until the page has opened them. */
  private browserLibrary: BrowserLibrary | null = null;
  /** The file of the library that the editor holds (it was edited from there, or saved there), so that saving it again is not a question. */
  private libraryPath: string | null = null;
  /** Where each imported file came from (`added` when it is not here). */
  private readonly origins = new Map<string, Origin>();
  private schemaPath = 'main.ksy';
  /** The text of the main schema; the editor shows it, or an imported file. */
  private mainText = '';
  private mainOrigin: Origin = 'typed';
  /** The imported file the editor shows; null: the main schema. */
  private active: string | null = null;
  /** The type to parse with; null: the schema's own. */
  private parseType: string | null = null;
  /** The schemas the last request is made of. */
  private found: InspectResponse | null = null;
  private diagnostics: Diagnostic[] = [];
  /** The id of the type that the last parse said it was parsing as. */
  private lastId: string | null = null;
  /** The editor is being given another text: that is not an edit. */
  private switching = false;
  private bytes: Uint8Array | null = null;
  private inputName: string | null = null;
  /** The layers of the opened file (a `.tar.gz` is gzip > tar), outermost first, when it holds files; and the one shown. */
  private layers: Layer[] = [];
  private layerIndex = 0;
  private notice: Diagnostic | null = null;
  private trace: TraceNode | null = null;
  /** The places jumped from, to go back to. */
  private readonly jumps = new History();
  /** The parsed value as JSON, as the last parse made it. */
  private value: unknown = null;
  private selection: Path | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  private readonly editor: SchemaEditor;
  private readonly tree: TreeView;
  private readonly archive: FilesView;
  private readonly hex: HexView;
  private readonly problems: ProblemsView;
  /** The Log tab of the Status pane. */
  private readonly logView: LogView;
  /** What the problems that come next are the result of, for the log: set by an action that has a name, then back to `Action`. */
  private actionName = 'Action';
  private readonly themes: Themes;
  private readonly radixes: Radixes;
  private readonly schemas: SchemaList;
  private readonly browser: TypeBrowser;
  private readonly help: Help;
  /** The types of this machine, when the page is served by `doe --ide`. */
  private localTypes: LocalType[] = [];
  /** The generation of the type libraries that the list holds, and what the server said of them last. */
  private libraryGeneration: number | null = null;
  private library: { lost: boolean; error: string | null; unwatched: string | null } = { lost: false, error: null, unwatched: null };
  /** The type of this machine that is in the editor, as it was read, to see that it changed on disk. */
  private loadedType: { path: string; text: string; files: string } | null = null;

  constructor(workerUrl: URL, wasmUrl: URL) {
    this.client = new DoeClient(workerUrl, wasmUrl);
    this.editor = new SchemaEditor(
      element('editor'),
      '',
      () => this.edited(),
      schemaHelp({
        language: () => this.language,
        found: () => this.found,
        files: () => this.files,
        importable: () => this.importable(),
        show: (path, from, to) => {
          if (path !== null) this.showFile(path);
          else if (this.active !== null) this.showFile(this.schemaPath);
          this.editor.revealRange(from, to);
        },
        say: (text) => this.say(text),
      }),
    );
    void this.client.language().then(
      (language) => {
        this.language = language;
        document.body.dataset.help = 'ready';
      },
      () => undefined,
    );
    this.schemas = new SchemaList(element('schemas'), element<HTMLSelectElement>('parse-type'), element('edit-note'), {
      select: (path) => this.showFile(path),
      remove: (path) => this.removeFile(path),
      type: (type) => this.chooseType(type),
      copy: (path) => this.copyFile(path),
    });
    this.browser = new TypeBrowser(element<HTMLDialogElement>('browse-dialog'), {
      canRank: () => this.canDetect(),
      rank: (entries) => this.rankEntries(entries),
      pick: (entry) => void this.pickEntry(entry),
      text: (entry) => this.entryText(entry),
      edit: (entry) => this.useBrowserType(entry.path, true),
      rename: (entry) => this.askLibrary({ mode: 'rename', path: entry.path }),
      remove: (entry) => this.askLibrary({ mode: 'delete', path: entry.path }),
      exportAll: () => void this.exportLibrary(this.browserLibrary?.list() ?? [], 'zip'),
      exportShown: (entries, as) => void this.exportLibrary(entries.flatMap((entry) => this.libraryFile(entry.path)), as),
      importTypes: () => this.openImport(),
    });
    this.alerts = new Alerts(element<HTMLDialogElement>('alert-dialog'), {
      statusShown: () => this.isShown('status'),
      showStatus: () => this.setVisible('status', true),
      logged: (items) => {
        this.logView.addProblems(items, this.actionName);
        this.actionName = 'Action';
      },
      settingChanged: () => {
        element<HTMLInputElement>('alerts-on').checked = this.alerts.enabled;
      },
    });
    this.help = new Help(element<HTMLDialogElement>('help-dialog'), element('help-body'), element('help'), element('help-close'));
    this.themes = new Themes((theme) => {
      this.editor.setTheme(theme);
      this.browser.setTheme(theme);
      this.help.setTheme(theme);
      this.archive.setTheme(highlightStyle(theme));
    });
    this.radixes = new Radixes(() => {
      this.tree.refresh();
      this.showFieldRadix();
    });
    this.tree = new TreeView(
      element('tree'),
      (path) => this.select(path, 'tree'),
      (key) => this.radixes.of(key),
      (path) => this.followPointer(path),
    );
    this.archive = new FilesView(element('files'), {
      select: (path) => this.select(path, 'files'),
      read: (from, to) => this.readInput(from, to),
      save: (entry) => this.saveEntry(entry),
      // only when the page has the input in memory: a file that stays on the machine is not in the worker
      hash: (algorithm, ranges) => (this.bytes && !this.serverInput ? this.client.digest(algorithm, ranges) : null),
      download: (name, text) => this.downloadText(name, text),
      say: (text) => {
        element('status').textContent = text;
        this.logView.add('info', text, 'Files');
      },
    });
    this.showRadix();
    this.hex = new HexView(element('hex'), (byte) => this.pickByte(byte));
    this.build = new BuildMode({
      schemaText: () => this.mainText,
      files: () => Object.fromEntries(this.files),
      bytes: () => this.bytes,
      editable: () => editable(this.mainOrigin, true),
      typeIds: () => (this.found?.schemas ?? []).filter((info) => info.path !== this.schemaPath).flatMap((info) => info.types),
      suggestedId: () => {
        const stem = (this.inputName ?? '').replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
        return /^[a-z]/.test(stem) ? stem.slice(0, 64) : undefined;
      },
      call: (request) => this.client.draft(request),
      setSchema: (text) => {
        if (this.active !== null) this.showFile(this.schemaPath);
        this.editor.setTextAsOneEdit(text);
      },
      say: (text) => this.say(text),
      showBytes: (range) => this.hex.setSelection(range ? { first: range.first, end: range.end, startBit: range.first * 8, endBit: range.end * 8 } : null),
    });
    this.problems = new ProblemsView(element('problems'), (item) => this.pickProblem(item));
    this.logView = new LogView(element('pane-status'), (position) => this.pickProblem({ severity: 'error', kind: 'request', message: '', position }));
    this.wire();
    this.keys();
    this.showThemes();
    this.themes.apply();
  }

  // ── the theme ───────────────────────────────────────────────────────────────

  /** Fill the picker: the system's setting, the built-in themes by variant, and the one that was loaded. */
  private showThemes(): void {
    const picker = element<HTMLSelectElement>('theme');
    const option = (value: string, text: string): HTMLOptionElement => {
      const item = document.createElement('option');
      item.value = value;
      item.textContent = text;
      return item;
    };
    picker.replaceChildren(option(SYSTEM, 'System (light or dark)'));
    for (const [label, variant] of [
      ['Dark', 'dark'],
      ['Light', 'light'],
    ] as const) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const theme of THEMES.filter((t) => t.variant === variant)) group.append(option(theme.id, theme.lowContrast ? `${theme.name} (low contrast)` : theme.name));
      picker.append(group);
    }
    const loaded = this.themes.loaded;
    if (loaded) picker.append(option(CUSTOM, `${loaded.name}${loaded.lowContrast ? ' (low contrast)' : ''} (loaded file)`));
    picker.value = this.themes.chosen;
  }

  private async openTheme(file: File | undefined): Promise<void> {
    if (!file) return;
    try {
      const theme = this.themes.load(await file.text());
      this.themeSaid(`theme ${theme.name} loaded from ${file.name}`);
      this.showThemes();
    } catch (error) {
      this.themeSaid(`${file.name} is not a theme: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Say what happened to a theme file, in the status and in the theme dialog (which is over the status). */
  private themeSaid(text: string): void {
    element('status').textContent = text;
    element('theme-note').textContent = text;
    this.logView.add('info', text, 'Theme');
  }

  /** Load the module, and bring back the saved work or the work of a link; a first visit has nothing in the editor. */
  async start(): Promise<DoeClient> {
    await this.client.start();
    element('version').textContent = this.client.version;
    this.local = await detectLocal();
    if (this.local) await this.showLocal(this.local);
    await this.loadGallery();
    this.browserLibrary = await BrowserLibrary.open();
    this.libraryChanged();
    await this.restore();
    this.refresh();
    return this.client;
  }

  // ── saved work, links, the gallery, export ─────────────────────────────────

  private work(): Work {
    const work: Work = { schema: this.mainText, files: Object.fromEntries(this.files), path: this.schemaPath };
    if (this.includePaths) work.include_paths = this.includePaths;
    if (this.parseType) work.type = this.parseType;
    if (this.mainOrigin !== 'typed') work.origin = this.mainOrigin;
    if (this.origins.size > 0) work.origins = Object.fromEntries(this.origins);
    if (this.radixes.count > 0) work.radixes = this.radixes.toJSON();
    return work;
  }

  private applyWork(work: Work): void {
    this.libraryPath = null;
    this.files.clear();
    this.origins.clear();
    for (const [name, text] of Object.entries(work.files)) this.files.set(name, text);
    for (const [name, origin] of Object.entries(work.origins ?? {})) if (this.files.has(name)) this.origins.set(name, origin);
    this.schemaPath = work.path;
    this.includePaths = work.include_paths;
    this.mainOrigin = work.origin ?? 'typed';
    this.parseType = work.type ?? null;
    this.radixes.replace(work.radixes);
    this.found = null;
    this.setMain(work.schema);
  }

  /** Show the main schema, with this text, in the editor. */
  private setMain(text: string): void {
    this.mainText = text;
    this.active = null;
    this.switching = true;
    this.editor.setText(text);
    this.switching = false;
    this.editor.setReadOnly(false);
    this.showFiles();
  }

  /**
   * Whether the person has changed the schema or opened a file since the page was loaded. The page starts by loading the
   * parser and the gallery, which takes a while, and the work that was remembered is put back only after that: what was
   * done meanwhile must not be taken away by it.
   */
  private touched = false;

  /** Open the work of a link (`#s=…`, made by an earlier version), or else the work this browser remembers. No file: the person opens it. */
  private async restore(): Promise<boolean> {
    if (this.touched) return false;
    const code = codeOfHash(location.hash);
    const shared = code ? await decodeWork(code) : null;
    if (code && !shared) {
      this.notice = { severity: 'error', kind: 'request', message: 'the link does not hold a schema', position: null };
    }
    const saved = shared ? null : recall();
    const work = shared ?? saved?.work;
    if (!work) return false;
    this.applyWork(work);
    this.lastInputName = saved?.inputName ?? null;
    this.bytes = null;
    this.inputName = null;
    this.hex.setBytes(null);
    return true;
  }

  /** Remember the schema and its imports in this browser. */
  private persist(): void {
    remember(this.work(), this.inputName ?? this.lastInputName);
  }

  private gallery: { repo: string; commit: string; formats: GalleryFormat[] } | null = null;

  /** The list of the formats of the Kaitai Struct gallery and of doe's own library; their definitions are fetched when one is used. */
  private async loadGallery(): Promise<void> {
    try {
      const response = await fetch('gallery.json');
      if (!response.ok) return;
      const gallery = (await response.json()) as NonNullable<App['gallery']>;
      if (!Array.isArray(gallery.formats) || gallery.formats.length === 0) return;
      this.gallery = gallery;
    } catch {
      // no gallery.json (a build without the submodule): the dialog has no gallery
    }
  }

  /** A file of the gallery, at the commit the page was built with; one of doe's own library is served with the page. */
  private async fetchGallery(path: string): Promise<string> {
    const gallery = this.gallery;
    if (!gallery) throw new Error('there is no gallery');
    const url = isBundled(path) ? path : `https://raw.githubusercontent.com/${gallery.repo}/${gallery.commit}/${path}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.text();
  }

  // ── finding the schema of a file ───────────────────────────────────────────

  private detection: { cancelled: boolean } | null = null;
  /** Look for the schema if the one in the editor does not parse the file that was just opened. */
  private detectIfItFails = false;

  private autoDetect(): boolean {
    try {
      return localStorage.getItem('doe.detect') === '1';
    } catch {
      return false;
    }
  }

  /** Whether there is a file to look for a schema of. */
  private canDetect(): boolean {
    return this.bytes !== null || this.serverInput !== null;
  }

  private showDetectReport(title: string, lines: { text: string; fit: boolean }[], offerAll: boolean): void {
    this.reveal('status');
    const box = element('detect-report');
    box.hidden = false;
    box.replaceChildren();
    const head = document.createElement('div');
    head.textContent = title;
    box.append(head);
    const list = document.createElement('ul');
    for (const line of lines) {
      const item = document.createElement('li');
      item.textContent = line.text;
      if (line.fit) item.className = 'fit';
      list.append(item);
    }
    box.append(list);
    if (offerAll) {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = 'detect-all';
      button.textContent = 'Try them all';
      button.title = 'Also try the formats that have no signature and whose name the file does not carry (slow)';
      button.addEventListener('click', () => void this.detect(true));
      box.append(button);
    }
  }

  /**
   * Find the schema of the opened file: the formats are put in an order by the
   * library (by signature, then by name) and the first that parses the file is
   * opened. `all` also tries the formats that have neither.
   */
  async detect(all = false): Promise<void> {
    if (!this.canDetect()) {
      element('status').textContent = 'open a file first: the schema is looked for from the file';
      return;
    }
    this.detectIfItFails = false;
    this.actionName = 'Detect';
    const run = { cancelled: false };
    this.detection = run;
    const status = element('status');
    // the result of a detection is in the status line and in the log (not "looking for the schema…")
    const done = (text: string, severity: 'info' | 'error' = 'info'): void => {
      status.textContent = text;
      this.logView.add(severity, text, 'Detect');
    };
    status.textContent = 'looking for the schema…';
    const cancel = element('cancel');
    cancel.hidden = false;
    try {
      if (this.serverInput && this.local) {
        const found = await this.local.detect(all);
        const lines = found.attempts.map((a) => ({ text: `${a.name} (${a.why}): ${a.fits ? 'parsed' : a.outcome}`, fit: a.fits }));
        if (found.chosen) {
          await this.openType(this.local, found.chosen.path);
          done(`detected ${found.chosen.name} (${found.attempts.length} tried)`);
          this.showDetectReport(`${found.chosen.name} parses the file`, lines, false);
        } else {
          done('no schema of this machine parses the file');
          lines.push({ text: `${found.known} types known, ${found.excluded} left out because the file does not start with their signature`, fit: false });
          this.showDetectReport('no schema fits', lines, !all);
        }
        return;
      }
      await this.browserFormatsReady;
      if (!this.gallery && this.browserFormats.length === 0) {
        done('there is no gallery to look in');
        return;
      }
      const found = await detectGallery(this.galleryDeps(run), this.inputName, all);
      const lines = found.attempts.map((a: Attempt) => ({ text: describe(a), fit: a.result === 'fit' }));
      if (found.chosen) {
        const { format, text, files } = found.chosen;
        const work = this.galleryWork(format.path, text, files);
        this.applyWork(work);
        this.layers = [];
        this.layerIndex = 0;
        this.renderLayers();
        this.refreshNow();
        const hides = isBrowserPath(format.path) ? this.builtInWith(format.id) : [];
        const hiding = hides.length > 0 ? ` (${format.path} hides ${hides.join(', ')})` : '';
        done(`detected ${format.id} (${found.attempts.length} tried)${hiding}`);
        this.showDetectReport(`${format.id} parses the file${hiding}`, lines, false);
        // a file that holds another file (a .tar.gz) is shown as that file
        await this.followPayload(work, format.id, run);
      } else if (run.cancelled) {
        done('detection cancelled');
      } else {
        done('no gallery format parses the file');
        lines.push({ text: `${found.known} formats known, ${found.excluded} left out because the file does not start with their signature`, fit: false });
        this.showDetectReport('no format fits', lines, !all);
      }
    } catch (error) {
      done(`detection stopped: ${error instanceof Error ? error.message : String(error)}`, 'error');
    } finally {
      cancel.hidden = this.detection !== run;
      if (this.detection === run) this.detection = null;
    }
  }

  /** What the detection needs from the page. */
  private galleryDeps(run: { cancelled: boolean }): Deps {
    const status = element('status');
    // a type of the browser library wins over the built-in types of its id
    const hidden = new Set(this.browserFormats.map((format) => format.id));
    return {
      formats: [...this.browserFormats, ...(this.gallery?.formats ?? []).filter((format) => !hidden.has(format.id))],
      order: (sources, name, every) => this.client.order(sources, name, every),
      fetchText: (path) => {
        if (!isBrowserPath(path)) return this.fetchGallery(path);
        const text = this.browserLibrary?.get(path.slice(BROWSER_BASE.length));
        return text === undefined ? Promise.reject(new Error(`${path} is not in the browser library any more`)) : Promise.resolve(text);
      },
      parse: (request) => this.client.parse(request),
      progress: (text) => {
        status.textContent = text;
      },
      cancelled: () => run.cancelled,
    };
  }

  /** The work that opens a format of the gallery (or of doe's own library) with the files it imports. */
  private galleryWork(path: string, text: string, files: Record<string, string>): Work {
    // the types of the browser library are in the schema's own files without the folder that detection gives them
    const strip = (name: string): string => (isBrowserPath(name) ? name.slice(BROWSER_BASE.length) : name);
    return {
      schema: text,
      files: Object.fromEntries(Object.entries(files).map(([name, content]) => [strip(name), content])),
      path: strip(path),
      include_paths: [''],
      origin: galleryOrigin(path),
      origins: Object.fromEntries(Object.keys(files).map((file) => [strip(file), galleryOrigin(file)])),
    };
  }

  // ── files inside files ─────────────────────────────────────────────────────

  /**
   * The schema that was found for the opened file says that the file holds another file (a gzip file holds a tar): decode it in
   * the worker, find the schema of that in the same way, and so on to a depth; then show the innermost layer. A payload that
   * cannot be decoded or that fits no schema leaves the layer that was found, with a note in the status.
   */
  private async followPayload(first: Work, firstType: string, run: { cancelled: boolean } | null): Promise<void> {
    const bytes = this.bytes;
    if (!bytes || this.serverInput || !this.gallery) return;
    const stack: Layer[] = [{ name: this.inputName ?? 'file', bytes, work: first, type: firstType }];
    const status = element('status');
    let note = '';
    try {
      while (stack.length < MAX_LAYERS) {
        const top = stack[stack.length - 1] as Layer;
        this.client.setInput(top.bytes);
        const signature = await this.client.signature({ schema: top.work.schema, files: top.work.files, path: top.work.path, include_paths: top.work.include_paths ?? [''], ...(top.work.type ? { type: top.work.type } : {}) });
        const payload = signature.ok ? signature.payload : null;
        if (!payload) break;
        status.textContent = `unwrapping ${top.type} (${payload.process})…`;
        let decoded: Uint8Array;
        try {
          decoded = await this.client.decode(payload.process, payload.from);
        } catch (error) {
          note = `could not unwrap ${top.type} (${payload.process}): ${error instanceof Error ? error.message.replace(/^doe stopped: /, '') : String(error)}`;
          break;
        }
        const name = payloadName(top.name);
        this.client.setInput(decoded);
        const found = await detectGallery(this.galleryDeps(run ?? { cancelled: false }), name, false);
        if (!found.chosen) {
          note = `the payload of ${top.type} (${decoded.length} bytes) fits no schema`;
          break;
        }
        stack.push({ name, bytes: decoded, work: this.galleryWork(found.chosen.format.path, found.chosen.text, found.chosen.files), type: found.chosen.format.id });
      }
    } catch (error) {
      note = `could not look inside: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (stack.length < 2) {
      this.client.setInput(bytes);
      if (note) status.textContent = `${status.textContent} · ${note}`;
      return;
    }
    this.layers = stack;
    this.showLayer(stack.length - 1);
    status.textContent = `${stack[0]?.name ?? 'file'} is ${describeLayers(stack)}${note ? ` · ${note}` : ''}`;
  }

  /** Show layer `index` of the opened file: its bytes in the Bytes pane and its schema in the editor. */
  private showLayer(index: number): void {
    const layer = this.layers[index];
    if (!layer) return;
    this.layerIndex = index;
    this.bytes = layer.bytes;
    this.inputName = layer.name;
    this.selection = null;
    this.archive.resetChecksums();
    this.client.setInput(layer.bytes);
    this.hex.setBytes(layer.bytes);
    this.applyWork(layer.work);
    this.renderLayers();
    this.refreshNow();
  }

  /** The line above the panes that names the layers and switches between them (only for a file that holds another file). */
  private renderLayers(): void {
    const nav = element('layers');
    nav.hidden = this.layers.length < 2;
    if (nav.hidden) {
      nav.replaceChildren();
      return;
    }
    const label = document.createElement('span');
    label.className = 'layers-label';
    label.textContent = 'Layers';
    const items: Node[] = [label];
    this.layers.forEach((layer, index) => {
      if (index > 0) {
        const arrow = document.createElement('span');
        arrow.className = 'layers-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '\u203a';
        items.push(arrow);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'layer';
      button.dataset.layer = String(index);
      button.title = `${layer.type}, ${layer.bytes.length} bytes${index === 0 ? ' (the file itself)' : ''}`;
      button.setAttribute('aria-current', String(index === this.layerIndex));
      const name = document.createElement('span');
      name.textContent = layer.name;
      const type = document.createElement('small');
      type.textContent = layer.type;
      button.append(name, type);
      button.addEventListener('click', () => {
        if (index !== this.layerIndex) this.showLayer(index);
      });
      items.push(button);
    });
    nav.replaceChildren(...items);
  }

  /** Fetch a format and the files it imports, at the commit the page was built with. */
  async openGallery(format: { path: string; imports: string[] }): Promise<void> {
    const gallery = this.gallery;
    if (!gallery) return;
    const status = element('status');
    status.textContent = `fetching ${format.path}…`;
    try {
      const get = (path: string): Promise<string> => this.fetchGallery(path);
      const [text, ...imports] = await Promise.all([format.path, ...format.imports].map(get));
      const files: Record<string, string> = {};
      for (const [index, path] of format.imports.entries()) files[path] = imports[index] ?? '';
      const work = this.galleryWork(format.path, text ?? '', files);
      this.applyWork(work);
      this.refreshNow();
      // a type chosen for the file itself that holds another file (gzip_file on a .tar.gz) is shown as what it holds
      if (this.bytes && this.layerIndex === 0) await this.followPayload(work, work.path.split('/').pop()?.replace(/\.(yaml|ksy)$/, '') ?? work.path, null);
    } catch (error) {
      this.raise([{ severity: 'error', kind: 'request', message: `could not fetch the format: ${String(error)}`, position: null }]);
      status.textContent = 'could not fetch the format';
    }
  }

  // ── saving the parsed value ────────────────────────────────────────────────

  /** The handle of the file that *Browse...* chose, where the browser lets a page choose one. */
  private saveHandle: SaveHandle | null = null;
  /** The name the dialog offered for the format, to tell whether the person changed it. */
  private saveDefault = '';

  /** The format of the dialog: `text`, or `json` (indented, as `--pretty`). */
  private saveFormat(): 'text' | 'json' {
    const chosen = document.querySelector<HTMLInputElement>('input[name="save-format"]:checked');
    return chosen?.value === 'json' ? 'json' : 'text';
  }

  private defaultName(format: 'text' | 'json'): string {
    return `${this.inputName ?? 'output'}.${format === 'text' ? 'txt' : 'json'}`;
  }

  private saveNote(text: string, bad = false): void {
    const note = element('save-note');
    note.textContent = text;
    note.classList.toggle('bad', bad);
  }

  /** Say something in the status line and to screen readers. */
  private say(text: string, action = 'Action'): void {
    element('status').textContent = text;
    element('layout-live').textContent = text;
    this.logView.add('info', text, action);
  }

  /** Where the person is: the byte the selected field starts at, and the field. */
  private here(): Place {
    const node = this.selection && this.trace ? nodeAt(this.trace, this.selection) : null;
    return { offset: (node && startByte(node)) ?? 0, path: this.selection ?? [] };
  }

  /** *Jump to what a field points at*: the value its `pos:` places or its `size:` measures, or (a guess) the value that starts at its number. */
  private followPointer(path: Path | null): void {
    if (!this.trace || !path) {
      this.say('select a field first');
      return;
    }
    const found = follow(this.trace, path, this.bytes?.length ?? this.hex.source.length);
    if ('error' in found) {
      this.say(found.error);
      return;
    }
    const origin = this.here();
    this.select(found.path, 'tree');
    this.jumps.leave(origin);
    this.jumps.arrive(this.here(), this.columns * 16);
    const name = pathText(this.trace, found.path);
    this.say(`→ 0x${found.offset.toString(16)}: ${name}${found.more > 0 ? ` (${found.more} more are decided by this field)` : ''}${found.guess ? ' — a guess: a value starts here, the schema does not say that this field points at it' : ''} (Alt+← comes back)`);
  }

  /** Back or forward to the nearest place that still exists. */
  private walkJumps(forward: boolean): void {
    if (!this.trace) return;
    this.jumps.remember(this.here());
    let skipped = 0;
    for (;;) {
      const place = this.jumps.walk(forward);
      if (!place) {
        this.say(skipped > 0 ? 'the other places are gone' : forward ? 'this is the newest place' : 'this is the oldest place: jumping makes more');
        return;
      }
      const node = nodeAt(this.trace, place.path);
      if (!node) {
        this.jumps.dropCurrent();
        skipped += 1;
        continue;
      }
      this.select(place.path, 'tree');
      this.say(`${forward ? 'forward' : 'back'} to 0x${place.offset.toString(16)} (${pathText(this.trace, place.path)})${skipped > 0 ? `, ${skipped} gone` : ''}`);
      return;
    }
  }

  /** *Copy as…*: ask in what form the selected field is copied. */
  private openCopyAs(): void {
    const node = this.selection && this.trace ? nodeAt(this.trace, this.selection) : null;
    if (!this.trace || !node) {
      element('status').textContent = 'select a field to copy first';
      element('layout-live').textContent = 'Select a field to copy first';
      return;
    }
    element('copy-name').textContent = this.selection && this.selection.length > 0 ? pathText(this.trace, this.selection) : '$';
    this.copyNote('');
    element<HTMLDialogElement>('copy-dialog').showModal();
    element<HTMLButtonElement>('copy-menu').querySelector<HTMLButtonElement>('button')?.focus();
  }

  private copyNote(text: string, bad = false): void {
    const note = element('copy-note');
    note.textContent = text;
    note.classList.toggle('bad', bad);
  }

  /** Copy the selected field in the form that `letter` says, and tell where it went. */
  private async copyAs(letter: string): Promise<void> {
    const node = this.selection && this.trace ? nodeAt(this.trace, this.selection) : null;
    if (!this.selection || !this.trace || !node) return;
    const key = node.integer ? this.tree.fieldAt(this.selection) : null;
    const shown = (key !== null ? integerText(node, this.radixes.of(key)) : null) ?? node.summary;
    const made = copyText(letter, { root: this.trace, path: this.selection, value: this.value, bytes: this.bytes, shown });
    if ('error' in made) {
      this.copyNote(made.error, true);
      return;
    }
    if (made.text.length > COPY_LIMIT) {
      this.copyNote(`${made.text.length} characters is more than the ${COPY_LIMIT} that can be copied here: save the value, or use doe --json`, true);
      return;
    }
    const name = COPY_FORMATS.find((format) => format.letter === letter)?.name ?? letter;
    let message: string;
    try {
      await navigator.clipboard.writeText(made.text);
      message = `copied ${name.toLowerCase()} of ${node.name}`;
    } catch {
      message = `the browser did not let the page write to the clipboard here: select the text below and copy it`;
      this.copyShow(made.text, message);
      return;
    }
    element<HTMLDialogElement>('copy-dialog').close();
    element('status').textContent = message;
    element('layout-live').textContent = message;
    this.logView.add('info', message, 'Copy');
  }

  /** The clipboard is not allowed: show the text in the dialog, selected, so that it can be copied by hand. */
  private copyShow(text: string, message: string): void {
    this.copyNote(message, true);
    let box = document.getElementById('copy-text') as HTMLTextAreaElement | null;
    if (!box) {
      box = document.createElement('textarea');
      box.id = 'copy-text';
      box.readOnly = true;
      box.rows = 4;
      box.setAttribute('aria-label', 'The text to copy');
      element('copy-note').after(box);
    }
    box.value = text;
    box.focus();
    box.select();
  }

  private copyAsSetup(): void {
    const dialog = element<HTMLDialogElement>('copy-dialog');
    element('copy-as-button').addEventListener('click', () => this.perform('copy-as'));
    element('copy-cancel').addEventListener('click', () => dialog.close());
    element('copy-menu').addEventListener('click', (event) => {
      const letter = (event.target as HTMLElement).closest<HTMLElement>('[data-copy]')?.dataset.copy;
      if (letter) void this.copyAs(letter);
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (COPY_FORMATS.some((format) => format.letter === event.key) && !(event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
        void this.copyAs(event.key);
      }
    });
    dialog.addEventListener('close', () => document.getElementById('copy-text')?.remove());
  }

  private openSave(): void {
    if (element<HTMLButtonElement>('save').disabled) return;
    this.saveHandle = null;
    this.saveDefault = this.defaultName(this.saveFormat());
    element<HTMLInputElement>('save-name').value = this.saveDefault;
    element('save-place').textContent = '';
    const picker = typeof (window as WindowWithPicker).showSaveFilePicker === 'function';
    element('save-browse').hidden = !picker;
    this.saveNote(picker ? '' : 'This browser cannot choose where to save: the file goes where its download setting says, or it asks.');
    element<HTMLDialogElement>('save-dialog').showModal();
  }

  /** The format changed: the name follows it unless the person wrote their own, and a place chosen for the other format is dropped. */
  private saveFormatChanged(): void {
    const name = element<HTMLInputElement>('save-name');
    if (name.value === this.saveDefault) {
      this.saveDefault = this.defaultName(this.saveFormat());
      name.value = this.saveDefault;
    }
    this.saveHandle = null;
    element('save-place').textContent = '';
  }

  /** *Browse...*: the system's save dialog, in the browsers that let a page open one. */
  private async browseSave(): Promise<void> {
    const pick = (window as WindowWithPicker).showSaveFilePicker;
    if (typeof pick !== 'function') return;
    const format = this.saveFormat();
    try {
      const handle = await pick.call(window, {
        suggestedName: element<HTMLInputElement>('save-name').value || this.defaultName(format),
        types: [format === 'text' ? { description: 'Text', accept: { 'text/plain': ['.txt'] } } : { description: 'JSON', accept: { 'application/json': ['.json'] } }],
      });
      this.saveHandle = handle;
      element<HTMLInputElement>('save-name').value = handle.name;
      element('save-place').textContent = `will be written to ${handle.name}, where you chose`;
      this.saveNote('');
    } catch (error) {
      // the person closed the dialog: nothing changes
      if (!(error instanceof DOMException && error.name === 'AbortError')) this.saveNote(`could not choose the file: ${String(error)}`, true);
    }
  }

  /** The whole value, rendered as the command line prints it; null (with the reason shown) when it cannot be made. */
  private async makeOutput(format: ExportFormat): Promise<string | null> {
    const request = this.request();
    let answer: ExportResponse;
    try {
      if (this.serverInput && this.local) answer = await this.local.export(request, format, new AbortController().signal);
      else if (this.bytes) answer = await this.client.export(request, format);
      else return null;
    } catch (error) {
      this.ended(error);
      this.saveNote('the value could not be made', true);
      return null;
    }
    if (!answer.ok || answer.output === null) {
      const problems = [...answer.diagnostics];
      if (answer.error) problems.push(answer.error);
      this.raise(problems);
      this.saveNote('there is nothing to save: the parse did not work', true);
      return null;
    }
    return answer.output;
  }

  /** *Save*: write to the chosen file, or download under the name in the dialog. */
  private async save(): Promise<void> {
    const format = this.saveFormat();
    const output = await this.makeOutput(format === 'text' ? 'text' : 'pretty');
    if (output === null) return;
    const typed = element<HTMLInputElement>('save-name').value.trim().replace(/[\\/]/g, '_');
    const name = typed === '' ? this.defaultName(format) : typed;
    try {
      if (this.saveHandle) {
        const writable = await this.saveHandle.createWritable();
        await writable.write(output);
        await writable.close();
      } else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([output], { type: format === 'text' ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8' }));
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      }
    } catch (error) {
      this.saveNote(`could not save: ${String(error)}`, true);
      return;
    }
    element<HTMLDialogElement>('save-dialog').close();
    element('status').textContent = `saved ${this.saveHandle?.name ?? name}`;
    this.logView.add('info', `saved ${this.saveHandle?.name ?? name}`, 'Save');
  }

  /** The page is served by `doe --ide`: offer its types and the file named on the command line. */
  private async showLocal(local: LocalApi): Promise<void> {
    const input = local.info.input;
    if (input) {
      const button = element('use-input');
      button.hidden = false;
      button.textContent = `Use ${input.name}`;
      button.title = `${input.size} bytes, read on this machine`;
      button.addEventListener('click', () => this.useServerInput(local, input));
    }
    const select = element<HTMLSelectElement>('types');
    select.addEventListener('change', () => {
      if (select.value) void this.openType(local, select.value);
    });
    element('types-reload').addEventListener('click', () => void this.reloadLibraries(local));
    element('types-reload-open').addEventListener('click', () => {
      if (this.loadedType) void this.openType(local, this.loadedType.path);
    });
    // The server tells us when the libraries change on this machine (no polling), and tells us how they are now when
    // the connection is made: that is the first load. Without a connection (or an answer) the list is asked for once.
    let first: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      first = resolve;
    });
    const fallback = (): void => {
      if (this.libraryGeneration === null) {
        this.libraryGeneration = -1;
        void this.refreshTypes(local).then(first);
      }
    };
    local.watch({
      event: (event) => void this.librariesChanged(local, event).then(first),
      open: () => this.libraryState({ lost: false }),
      lost: () => {
        this.libraryState({ lost: true });
        fallback();
      },
    });
    setTimeout(fallback, 3000);
    await loaded;
  }

  /** Ask for the list of types again and show it, keeping the choice and, in the browser of types, the filter. */
  private async refreshTypes(local: LocalApi): Promise<void> {
    try {
      const types = await local.types();
      this.localTypes = types;
      const select = element<HTMLSelectElement>('types');
      const kept = select.value;
      select.innerHTML = '<option value="">choose…</option>';
      for (const type of types) {
        const option = document.createElement('option');
        option.value = type.path;
        option.textContent = type.doc ? `${type.id} — ${type.doc}` : type.id;
        select.append(option);
      }
      if (types.some((type) => type.path === kept)) select.value = kept;
      element('types-box').hidden = types.length === 0;
      element('types-reload').title = `Read the type libraries of this machine again (L); last read at ${new Date().toLocaleTimeString()}`;
      if (this.browser.isOpen) this.browseTypes();
      this.libraryState({ readError: null });
    } catch (error) {
      // the list that is shown stays: a broken library does not empty it
      this.libraryState({ readError: `could not list the types: ${String(error)}` });
    }
  }

  /** The server read the libraries again (or told the page for the first time). */
  private async librariesChanged(local: LocalApi, event: LibrariesEvent): Promise<void> {
    this.libraryState({ lost: false, error: event.error, unwatched: event.unwatched });
    if (event.generation === this.libraryGeneration) return;
    this.libraryGeneration = event.generation;
    await this.refreshTypes(local);
    await this.checkOpenType(local);
  }

  /** Read the libraries again now, whatever the watcher says. */
  private async reloadLibraries(local: LocalApi): Promise<void> {
    try {
      this.libraryGeneration = await local.reload();
      await this.refreshTypes(local);
      await this.checkOpenType(local);
      element('status').textContent = 'read the type libraries of this machine again';
    } catch (error) {
      this.libraryState({ readError: `could not read the type libraries again: ${String(error)}` });
    }
  }

  /** Remember what the server said of the libraries and say what matters of it, beside the list and in the status. */
  private libraryState(change: { lost?: boolean; error?: string | null; unwatched?: string | null; readError?: string | null }): void {
    if (change.lost !== undefined) this.library.lost = change.lost;
    if (change.error !== undefined) this.library.error = change.error;
    if (change.unwatched !== undefined) this.library.unwatched = change.unwatched;
    const said =
      change.readError ??
      (this.library.lost
        ? 'lost the connection to doe --ide'
        : this.library.error
          ? `the type libraries could not be read: ${this.library.error}`
          : this.library.unwatched
            ? `the type libraries are not watched (${this.library.unwatched}): use the reload button`
            : '');
    const note = element('types-note');
    note.textContent = said;
    note.classList.toggle('bad', said !== '' && !said.startsWith('the type libraries are not watched'));
    if (said !== '' && (change.readError || change.error)) element('status').textContent = said;
  }

  /** The type that is in the editor may have changed on disk: say so, and offer to load it; never replace the text by ourselves. */
  private async checkOpenType(local: LocalApi): Promise<void> {
    const loaded = this.loadedType;
    const notice = element('types-changed');
    if (!loaded || this.mainOrigin !== 'library' || this.schemaPath !== loaded.path) {
      notice.hidden = true;
      return;
    }
    const name = loaded.path.split(/[\\/]/).pop() ?? loaded.path;
    try {
      const now = await local.schema(loaded.path);
      if (now.text === loaded.text && JSON.stringify(now.files) === loaded.files) {
        notice.hidden = true;
        return;
      }
      element('types-changed-text').textContent = `${name} changed on this machine`;
      element('types-reload-open').hidden = false;
    } catch {
      element('types-changed-text').textContent = `${name} is no longer among the types of this machine`;
      element('types-reload-open').hidden = true;
    }
    notice.hidden = false;
  }

  /** Put a type of this machine, with the files it imports, in the editor. */
  async openType(local: LocalApi, path: string): Promise<void> {
    const schema = await local.schema(path);
    this.files.clear();
    this.origins.clear();
    for (const [name, text] of Object.entries(schema.files)) {
      this.files.set(name, text);
      this.origins.set(name, 'library');
    }
    this.schemaPath = schema.path;
    this.includePaths = schema.include_paths;
    this.mainOrigin = 'library';
    this.loadedType = { path: schema.path, text: schema.text, files: JSON.stringify(schema.files) };
    element('types-changed').hidden = true;
    this.parseType = null;
    this.found = null;
    this.setMain(schema.text);
    this.refreshNow();
  }

  private useServerInput(local: LocalApi, input: { name: string; size: number }): void {
    this.touched = true;
    element<HTMLButtonElement>('detect').disabled = false;
    this.serverInput = input;
    this.layers = [];
    this.layerIndex = 0;
    this.renderLayers();
    this.archive.resetChecksums();
    this.bytes = null;
    this.inputName = input.name;
    this.selection = null;
    this.hex.setBytes(new RemoteBytes(input.size, (offset, len) => local.range(offset, len), () => this.hex.repaint()));
    this.refreshNow();
  }

  private setInput(bytes: Uint8Array, name: string): void {
    this.touched = true;
    this.layers = [];
    this.layerIndex = 0;
    this.renderLayers();
    this.serverInput = null;
    this.archive.resetChecksums();
    this.lastInputName = null;
    this.bytes = bytes;
    this.inputName = name;
    this.client.setInput(bytes);
    this.hex.setBytes(bytes);
    element<HTMLButtonElement>('detect').disabled = false;
  }

  // ── the keys ───────────────────────────────────────────────────────────────

  private lastPane: PaneName = 'parsed';
  /** The scroll offsets that a change of the layout must not lose (keep.ts). */
  private readonly positions = new Positions();
  /** The order of the panes in the places of the page, the ones that are closed, and the sizes (layout.ts). */
  private layout: Layout = loadLayout();
  /** The separators between the panes (resize.ts). */
  private splitters: Splitters | null = null;
  /** Where the last search of the bytes found its match. */
  private byteFound: number | null = null;
  private searches: Record<'parsed' | 'bytes' | 'status', PaneSearch> | null = null;

  /** Set up the search bars, the keys and what the buttons say about their keys. */
  private keys(): void {
    const bar = (id: string): HTMLElement => element(id).querySelector<HTMLElement>('.pane-title') ?? element(id);
    this.searches = {
      parsed: new PaneSearch(bar('pane-tree'), 'the parsed value', this.parsedSearch(), () => this.focusPane('parsed')),
      bytes: new PaneSearch(bar('pane-hex'), 'the bytes', this.bytesSearch(), () => this.focusPane('bytes')),
      status: new PaneSearch(bar('pane-status'), 'the status', this.statusSearch(), () => this.focusPane('status')),
    };
    for (const name of PANES) {
      element(PANE_IDS[name]).addEventListener('focusin', () => {
        this.lastPane = name;
      });
    }
    this.layoutSetup();
    closeAllOnBackdropClick();
    this.columnsSetup();
    this.copyAsSetup();
    element('files-toggle').addEventListener('click', () => this.toggleFiles());
    element('hash-toggle').addEventListener('click', () => this.openHashMenu());
    this.wireHashMenu();
    const buttons: Record<string, Action> = {
      'open-input': 'open-file',
      'open-schema': 'open-schema',
      'new-schema': 'new-schema',
      'add-files': 'imports',
      browse: 'browse',
      detect: 'detect',
      save: 'save',
      help: 'help',
      'theme-button': 'theme',
      cancel: 'cancel',
      'columns-button': 'columns',
      'copy-as-button': 'copy-as',
      'detect-auto': 'auto',
    };
    for (const [id, action] of Object.entries(buttons)) {
      const key = keyOf(action);
      if (!key) continue;
      const control = element(id);
      const target = control.closest('label') ?? control;
      target.title = target.title ? `${target.title} (${key})` : `${target.textContent?.trim() || id} (${key})`;
      control.setAttribute('aria-keyshortcuts', key);
    }
    element('theme-button').addEventListener('click', () => this.perform('theme'));
    element('theme-close').addEventListener('click', () => element<HTMLDialogElement>('theme-dialog').close());
    element('keys-close').addEventListener('click', () => element<HTMLDialogElement>('keys-dialog').close());
    document.addEventListener('keydown', (event) => this.onKey(event));
  }

  private onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    if (event.ctrlKey || event.metaKey) return;
    // Alt works only with Shift and a letter (the keys that move a pane) and with the arrows (back and forward)
    if (event.altKey && !(event.shiftKey && keyName(event).startsWith('Alt+Shift+')) && !keyName(event).startsWith('Alt+Arrow')) return;
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') {
      // out of the editor, to its pane, so that the keys work again
      if ((event.target as Element | null)?.closest('.cm-editor')) this.focusPane('schema', true);
      else this.restoreMaximized();
      return;
    }
    const name = keyName(event);
    const entry = KEYS.find((candidate) => candidate.key === name);
    if (!entry) return;
    if (isField(event.target) && !entry.inFields) return;
    if ((name === 'Tab' || name === 'Shift+Tab') && !this.onPane(event.target)) return;
    if (entry.needs && !this.available(entry.needs)) return;
    event.preventDefault();
    this.perform(entry.action);
  }

  /** Whether the focus is on a pane or its main part (not on a button or a field of it), where Tab goes on to the next pane. */
  private onPane(target: EventTarget | null): boolean {
    return target === document.body || (target instanceof Element && target.matches('section, .tree, .hex, #files-list'));
  }

  private available(needs: Needs): boolean {
    if (needs === 'file') return this.canDetect();
    if (needs === 'parsed') return !element<HTMLButtonElement>('save').disabled;
    if (needs === 'filesystem') return this.archive.has;
    if (needs === 'comparing') return this.comparison !== null;
    if (needs === 'building') return this.build.ready;
    return !element('cancel').hidden;
  }

  private currentPane(): PaneName {
    const active = document.activeElement;
    for (const name of PANES) if (active && element(PANE_IDS[name]).contains(active)) return name;
    return this.isShown(this.lastPane) ? this.lastPane : (shown(this.layout)[0] ?? 'schema');
  }

  /** Put the focus in a pane. `plain`: on the pane itself, not on what is in it (out of the editor). */
  private focusPane(name: PaneName, plain = false): void {
    this.lastPane = name;
    const section = element(PANE_IDS[name]);
    if (plain) section.focus();
    else if (name === 'schema') this.editor.focus();
    else if (name === 'parsed') this.focusParsed();
    else if (name === 'bytes') this.hex.focus();
    else section.focus();
  }

  /** The focus in the Parsed pane goes to the view that is shown: the tree of fields or the files of an archive. */
  private focusParsed(): void {
    if (this.filesShown()) this.archive.focus();
    else this.tree.focus();
  }

  // ── the Files view of an archive ────────────────────────────────────────────

  /** Whether the person wants the files (the default when there are some) and not the tree of fields. */
  private filesWanted = true;

  private filesShown(): boolean {
    return this.archive.has && this.filesWanted;
  }

  /** Show the listing of the new result, and the button that switches to it, only for a file system. */
  private showArchive(listing: Listing | null | undefined): void {
    this.archive.setListing(listing);
    element('files-toggle').hidden = !this.archive.has;
    element('hash-toggle').hidden = !this.archive.has;
    // the choice of the last time is put on the first archive that is opened
    if (this.archive.has && !this.checksumRestored) {
      this.checksumRestored = true;
      const remembered = this.rememberedChecksum();
      if (remembered !== null) this.setChecksum(remembered, false);
    }
    this.drawFilesMode();
  }

  /** Whether the remembered checksum has been put on the Files view (once, for the first archive). */
  private checksumRestored = false;

  /** The checksum that was chosen last time, from the browser's storage. */
  private rememberedChecksum(): string | null {
    try {
      const id = localStorage.getItem('doe.checksum');
      return ALGORITHMS.some((a) => a.id === id) ? id : null;
    } catch {
      return null;
    }
  }

  /** Show the checksum of an algorithm (null: none) in the Files view, and remember the choice. */
  private setChecksum(id: string | null, remember = true): void {
    if (!this.archive.has) return;
    this.archive.setChecksums(id);
    const on = this.archive.checksumAlgorithm !== null;
    element('hash-toggle').setAttribute('aria-pressed', String(on));
    if (remember) {
      try {
        if (id === null) localStorage.removeItem('doe.checksum');
        else localStorage.setItem('doe.checksum', id);
      } catch {
        // the choice is for this page only
      }
    }
    // the column is in the Files view
    if (on && !this.filesShown()) this.toggleFiles();
  }

  /** The key m (step 1) and M (step -1): the next algorithm, off after the last. */
  private cycleChecksum(step: 1 | -1): void {
    if (!this.archive.has) return;
    this.setChecksum(cycleAlgorithm(this.archive.checksumAlgorithm, step));
  }

  /** The menu of the hash button: the algorithms, the one in use marked, and none. */
  private openHashMenu(): void {
    const menu = element('hash-menu');
    const button = element('hash-toggle');
    if (!menu.hidden) {
      this.closeHashMenu();
      return;
    }
    const current = this.archive.checksumAlgorithm;
    menu.replaceChildren();
    const item = (id: string | null, text: string): HTMLButtonElement => {
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.setAttribute('role', 'menuitemradio');
      entry.setAttribute('aria-checked', String(id === current));
      entry.dataset.algorithm = id ?? '';
      entry.textContent = text;
      entry.addEventListener('click', () => {
        this.setChecksum(id);
        this.closeHashMenu();
      });
      menu.append(entry);
      return entry;
    };
    for (const algorithm of ALGORITHMS) item(algorithm.id, algorithm.label);
    item(null, 'None');
    const box = button.getBoundingClientRect();
    menu.style.top = `${box.bottom + 2}px`;
    menu.style.left = `${Math.max(4, Math.min(box.left, window.innerWidth - 150))}px`;
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    (menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu.querySelector<HTMLElement>('button'))?.focus();
  }

  private closeHashMenu(focusButton = true): void {
    const menu = element('hash-menu');
    if (menu.hidden) return;
    menu.hidden = true;
    element('hash-toggle').setAttribute('aria-expanded', 'false');
    if (focusButton) element('hash-toggle').focus();
  }

  /** The keys of the open menu, and a click elsewhere closes it. */
  private wireHashMenu(): void {
    const menu = element('hash-menu');
    menu.addEventListener('keydown', (event) => {
      const items = [...menu.querySelectorAll<HTMLElement>('button')];
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'Escape') this.closeHashMenu();
      else if (event.key === 'ArrowDown') items[(at + 1) % items.length]?.focus();
      else if (event.key === 'ArrowUp') items[(at - 1 + items.length) % items.length]?.focus();
      else if (event.key === 'Home') items[0]?.focus();
      else if (event.key === 'End') items[items.length - 1]?.focus();
      else if (event.key === 'Tab') this.closeHashMenu(false);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as Node;
      if (!menu.hidden && !menu.contains(target) && !element('hash-toggle').contains(target)) this.closeHashMenu(false);
    });
  }

  /** Download a text as a file. */
  private downloadText(name: string, text: string): void {
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  private drawFilesMode(): void {
    const on = this.filesShown();
    element('files').hidden = !on;
    element('tree').hidden = on;
    element('files-toggle').setAttribute('aria-pressed', String(on));
  }

  /** Switch between the files of an archive and the tree of fields (the key F and the button). */
  private toggleFiles(): void {
    if (!this.archive.has) return;
    this.filesWanted = !this.filesWanted;
    this.drawFilesMode();
    this.focusParsed();
    if (this.selection) this.archive.syncSelection(this.selection);
  }

  /** The bytes of the input from `from` to `to`, or undefined when the page has not got them all (a file that stays on disk). */
  private readInput(from: number, to: number): Uint8Array | undefined {
    const source = this.hex.source;
    const end = Math.min(to, source.length);
    source.want(from, end);
    const out = new Uint8Array(Math.max(0, end - from));
    for (let i = from; i < end; i += 1) {
      const byte = source.byteAt(i);
      if (byte === undefined) return undefined;
      out[i - from] = byte;
    }
    return out;
  }

  /** Download the contents of an entry as a file named like it. */
  private saveEntry(entry: FsEntry): void {
    if (!entry.data) return;
    const bytes = this.readInput(entry.data[0], entry.data[1]);
    if (!bytes) {
      element('status').textContent = 'the bytes of this entry are not all loaded in the page; use doe --ide to save from the machine';
      return;
    }
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }));
    link.href = url;
    link.download = entry.path[entry.path.length - 1] ?? 'entry';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  private cyclePane(step: 1 | -1): void {
    const open = shown(this.layout);
    const at = open.indexOf(this.currentPane());
    this.focusPane(open[(at + step + open.length) % open.length] ?? 'schema');
  }

  /**
   * Focus the pane that lies in a direction from the current one, as the page is laid out now (one column, two or
   * three): the nearest pane whose box is entirely past this one's edge, preferring the one that shares the most of
   * its width or height. At the edge nothing happens.
   */
  private movePane(dx: number, dy: number): void {
    const target = this.neighbour(dx, dy);
    if (target) this.focusPane(target);
  }

  /** The pane that lies in a direction from the current one (see `movePane`), or null at the edge. */
  private neighbour(dx: number, dy: number): PaneName | null {
    const here = this.currentPane();
    const from = element(PANE_IDS[here]).getBoundingClientRect();
    let best: { name: PaneName; gap: number; overlap: number } | null = null;
    for (const name of PANES) {
      if (name === here) continue;
      const box = element(PANE_IDS[name]).getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const gap = dx > 0 ? box.left - from.right : dx < 0 ? from.left - box.right : dy > 0 ? box.top - from.bottom : from.top - box.bottom;
      if (gap < -1) continue;
      const overlap = dx !== 0 ? Math.min(from.bottom, box.bottom) - Math.max(from.top, box.top) : Math.min(from.right, box.right) - Math.max(from.left, box.left);
      if (overlap <= 0) continue;
      if (!best || gap < best.gap - 1 || (Math.abs(gap - best.gap) <= 1 && overlap > best.overlap)) best = { name, gap, overlap };
    }
    return best ? best.name : null;
  }

  // ── the layout ─────────────────────────────────────────────────────────────

  /** Put the panes where they were left, and make them draggable by their titles. */
  private layoutSetup(): void {
    const main = document.querySelector('main') as HTMLElement;
    applyLayout(main, PANE_IDS, this.layout);
    this.splitters = new Splitters({
      main,
      host: element('splitters'),
      layout: () => this.layout,
      ids: PANE_IDS,
      name: (place) => NAMES[shown(this.layout)[place - 1] ?? 'schema'],
      change: (mode, sizes, message) => this.setSizes(mode, sizes, message),
    });
    this.splitters.sync();
    this.layoutChanged(false);
    element('layout-reset').addEventListener('click', () => this.resetLayout());
    element('panes-button').addEventListener('click', () => this.perform('panes'));
    element('dock-close').addEventListener('click', () => element<HTMLDialogElement>('dock-dialog').close());
    element('panes-close').addEventListener('click', () => element<HTMLDialogElement>('panes-dialog').close());
    const alertsOn = element<HTMLInputElement>('alerts-on');
    alertsOn.checked = this.alerts.enabled;
    alertsOn.addEventListener('change', () => {
      this.alerts.enabled = alertsOn.checked;
    });
    // every pane has a button at the top right of its title bar that closes it
    for (const name of PANES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pane-close icon';
      button.setAttribute('aria-label', `Close the ${NAMES[name]} pane`);
      button.title = `Close the ${NAMES[name]} pane (x)`;
      button.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M5 5l14 14M19 5L5 19"/></svg>';
      button.addEventListener('click', () => this.setVisible(name, false));
      const title = element(PANE_IDS[name]).querySelector<HTMLElement>('.pane-title');
      // the maximize button comes before the close button, and the title bar maximizes with a double-click
      const maximize = document.createElement('button');
      maximize.type = 'button';
      maximize.className = 'pane-maximize icon';
      maximize.dataset.pane = name;
      maximize.addEventListener('click', () => this.toggleMaximized(name));
      title?.append(maximize, button);
      title?.addEventListener('dblclick', (event) => {
        // the empty part of the bar and its heading, not a button, a box or the search bar
        if (event.target instanceof Element && event.target.closest('button, input, select, textarea, label, a, .pane-search')) return;
        window.getSelection()?.removeAllRanges();
        this.toggleMaximized(name);
      });
      this.maximizeButton(name);
    }
    // a grip at the left of each title bar shows that the pane can be dragged; the empty part of the bar drags too (with a mouse)
    for (const name of PANES) {
      // Status is fixed along the bottom: it is not dragged
      if (!isMovable(name)) continue;
      const grip = document.createElement('span');
      grip.className = 'pane-grip';
      grip.title = `Drag to dock the ${NAMES[name]} pane at a corner or a side, or on another pane to swap them. Click (or press P) to choose the place from a list`;
      grip.addEventListener('click', () => this.openPlaceDialog(name));
      grip.setAttribute('aria-hidden', 'true');
      grip.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" focusable="false"><path fill="currentColor" d="M8 5a1.8 1.8 0 1 1 0 .01zM16 5a1.8 1.8 0 1 1 0 .01zM8 12a1.8 1.8 0 1 1 0 .01zM16 12a1.8 1.8 0 1 1 0 .01zM8 19a1.8 1.8 0 1 1 0 .01zM16 19a1.8 1.8 0 1 1 0 .01z"/></svg>';
      element(PANE_IDS[name]).querySelector('.pane-title')?.prepend(grip);
    }
    new PaneDrag({
      panes: PANES.filter(isMovable).map((name) => ({ name, section: element(PANE_IDS[name]), label: NAMES[name] })),
      shown: () => shownMovable(this.layout),
      dock: () => dockOf(this.layout),
      narrow: () => currentMode() === 'narrow',
      enabled: () => this.maximized === null,
      drop: (name, zone) => this.dockPane(name, zone),
      swap: (name, target) => this.swapPanes(name, target),
    });
  }

  /** Use a new layout: put the panes in it, keep it, say what happened, and give the focus back (moving elements drops it). */
  private commit(layout: Layout, message: string, focus?: PaneName): void {
    const had = document.activeElement;
    const selection = boxSelection(had);
    const caret = had?.closest('.cm-editor') ? this.editor.selection() : null;
    this.positions.remember(this.sections());
    this.layout = layout;
    applyLayout(document.querySelector('main') as HTMLElement, PANE_IDS, layout);
    saveLayout(layout);
    this.splitters?.sync();
    this.layoutChanged(true, message);
    // what moving the elements took away comes back: the focus with the caret or selection, and then the scroll
    // offsets (giving the focus back can scroll the caret into view, which is not where the user had left the pane)
    // the offsets before the focus too, so that an editor draws the part of the text that was in view when it is given
    // the focus, and not the top of it
    this.positions.apply();
    if (focus) this.focusPane(focus);
    else this.giveFocusBack(had, selection, caret);
    this.positions.restore();
    this.panesList();
  }

  /** The four panes' elements. */
  private sections(): HTMLElement[] {
    return PANES.map((name) => element(PANE_IDS[name]));
  }

  /** Put the focus back on the element that had it before the panes were moved, with its caret. */
  private giveFocusBack(had: Element | null, selection: BoxSelection | null, caret: EditorSelection | null): void {
    if (!(had instanceof HTMLElement) || !document.contains(had) || had.closest('[hidden]')) return;
    // the editor keeps its selection in its state: its own focus puts the caret there, and the state is set again
    // even when the browser says the focus never left (a moved editor can have its selection reset)
    if (had.closest('.cm-editor')) {
      this.editor.focus();
      if (caret) this.editor.restoreSelection(caret);
      return;
    }
    if (had === document.activeElement) return;
    had.focus({ preventScroll: true });
    putBackSelection(had, selection);
  }

  /** A pane was dropped on a position of the area (or chosen from the list of them): dock it there. */
  private dockPane(name: Movable, zone: Zone): void {
    if (this.maximized) return;
    const dock = dockOf(this.layout);
    const tree = dockTo(dock.tree, name, zone);
    if (!tree) return;
    const next = withDock(this.layout, { ...dock, tree });
    this.commit(next, `${NAMES[name]} docked at the ${ZONE_NAMES[zone]}: ${this.describeDock(next)}`);
  }

  /** "Schema left, Parsed top right, Bytes bottom right" for a screen reader. */
  private describeDock(layout: Layout): string {
    const tree = dockOf(layout).tree;
    const open = shownMovable(layout);
    const parts = [...open].map((pane) => {
      const zone = zoneOf(tree, pane);
      return `${NAMES[pane]} ${zone ? ZONE_NAMES[zone] : 'in the middle'}`;
    });
    return parts.join(', ');
  }

  private swapPanes(a: PaneName, b: PaneName): void {
    if (!isMovable(a) || !isMovable(b)) {
      element('layout-live').textContent = 'The Status pane is fixed along the bottom';
      return;
    }
    this.commit(swapped(this.layout, a, b), `${NAMES[a]} and ${NAMES[b]} swapped places`);
  }

  /** The list of the eight positions, for choosing the place of a pane with the keyboard. */
  private openPlaceDialog(name: PaneName = this.currentPane()): void {
    if (!isMovable(name)) {
      element('layout-live').textContent = 'The Status pane is fixed along the bottom';
      return;
    }
    if (this.maximized) {
      element('layout-live').textContent = 'A pane is maximized: press f or Esc to restore the others';
      return;
    }
    const count = shownMovable(this.layout).size;
    if (currentMode() === 'narrow' || offered(count).length === 0) {
      element('layout-live').textContent = currentMode() === 'narrow' ? 'The panes are one under the other in a narrow window: there is nothing to dock to' : 'There is no other pane to dock against';
      return;
    }
    const allowed = new Set(offered(count));
    element('dock-title').textContent = `Place the ${NAMES[name]} pane`;
    const grid = element('dock-grid');
    const cells: HTMLElement[] = [];
    const layout: (Zone | null)[] = ['tl', 't', 'tr', 'l', null, 'r', 'bl', 'b', 'br'];
    for (const zone of layout) {
      if (zone === null) {
        const here = document.createElement('div');
        here.className = 'dock-here';
        here.textContent = NAMES[name];
        cells.push(here);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = ZONE_NAMES[zone];
      button.dataset.zone = zone;
      button.disabled = !allowed.has(zone) || dockTo(dockOf(this.layout).tree, name, zone) === null;
      button.addEventListener('click', () => {
        element<HTMLDialogElement>('dock-dialog').close();
        this.dockPane(name, zone);
        this.focusPane(name);
      });
      cells.push(button);
    }
    grid.replaceChildren(...cells);
    const dialog = element<HTMLDialogElement>('dock-dialog');
    dialog.showModal();
    // the arrow keys move over the nine places like a map
    grid.onkeydown = (event: KeyboardEvent) => {
      const buttons = [...grid.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const at = buttons.findIndex((b) => b === document.activeElement);
      const index = layout.findIndex((z) => z === (document.activeElement as HTMLElement | null)?.dataset.zone);
      const move: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
      const delta = move[event.key];
      if (delta === undefined || at < 0) return;
      for (let step = 1; step < 9; step += 1) {
        const next = index + delta * step;
        const zone = layout[next];
        if (next < 0 || next > 8 || (Math.abs(delta) === 1 && Math.floor(next / 3) !== Math.floor(index / 3))) break;
        const button = zone ? grid.querySelector<HTMLButtonElement>(`button[data-zone="${zone}"]:not(:disabled)`) : null;
        if (button) {
          event.preventDefault();
          button.focus();
          return;
        }
      }
    };
    grid.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }

  /** The pane moved one place in a direction: it takes the place of the pane that is there. */
  private moveBy(dx: number, dy: number): void {
    const here = this.currentPane();
    const target = this.neighbour(dx, dy);
    if (target) this.swapPanes(here, target);
  }

  private resetLayout(): void {
    if (isDefault(this.layout)) return;
    this.commit(defaultLayout(), 'The panes are back in their places');
  }

  /** The sizes of a mode were set by a separator (or put back to the default): keep them, and say what they are. */
  private setSizes(mode: Mode, sizes: Sizes | undefined, message: string): void {
    // a separator of the dock changes the dock, not the sizes of a mode
    this.layout = sizes?.dock ? withDock(this.layout, sizes.dock) : withSizes(this.layout, mode, sizes);
    saveLayout(this.layout);
    this.layoutChanged(true, message);
  }

  /** Show the reset button when the layout is not the default, and say what happened to a screen reader. */
  private layoutChanged(announce: boolean, message = ''): void {
    element('layout-reset').hidden = isDefault(this.layout);
    if (announce) element('layout-live').textContent = message;
  }

  private isShown(name: PaneName): boolean {
    return !this.layout.hidden.includes(name);
  }

  /** Close or show a pane. Schema stays; when the pane that has the focus is closed, the focus goes to the next one that is shown. */
  private setVisible(name: PaneName, visible: boolean, focusIt = false): void {
    if (this.isShown(name) === visible) {
      if (visible && focusIt) this.focusPane(name);
      return;
    }
    if (!visible && this.maximized === name) this.restoreMaximized();
    const next = withVisible(this.layout, name, visible);
    let focus: PaneName | undefined;
    // the pane that has the focus (or had it last) is closed: the focus goes to the next one that is shown
    if (!visible && (element(PANE_IDS[name]).contains(document.activeElement) || (this.lastPane === name && document.activeElement === document.body))) {
      const open = shown(this.layout);
      focus = open[(open.indexOf(name) + 1) % open.length];
      // the last pane that was shown: the focus goes to the button that opens the list of the panes
      if (focus === name || focus === undefined) {
        focus = undefined;
        element('panes-button').focus();
      }
    }
    if (visible && focusIt) focus = name;
    this.commit(next, `The ${NAMES[name]} pane is ${visible ? 'shown' : 'closed'}`, focus);
  }

  /** Show a pane if it was closed (a message must not be lost), without taking the focus. */
  private reveal(name: PaneName): void {
    if (!this.isShown(name)) this.setVisible(name, true);
  }

  /** The pane that fills the page, if one does. It is a state of the view, not of the layout: it is not kept. */
  private maximized: PaneName | null = null;

  /** Draw the button of a pane: the icon and the name say maximize, or restore when the pane is maximized. */
  private maximizeButton(name: PaneName): void {
    const button = element(PANE_IDS[name]).querySelector<HTMLButtonElement>('.pane-maximize');
    if (!button) return;
    const on = this.maximized === name;
    const label = `${on ? 'Restore' : 'Maximize'} the ${NAMES[name]} pane`;
    button.setAttribute('aria-label', label);
    button.title = `${label} (f)`;
    button.setAttribute('aria-pressed', String(on));
    // the conventional icons: one square to maximize, two overlapping squares to restore
    button.innerHTML = on
      ? '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="M8 8V4h12v12h-4M4 8h12v12H4z"/></svg>'
      : '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><rect x="4" y="4" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>';
  }

  /** Make a pane fill the page, or put the page back. The other panes are hidden by the style sheet, not closed. */
  private toggleMaximized(name: PaneName): void {
    if (!this.isShown(name)) return;
    const was = this.maximized;
    // the panes that are hidden while one fills the page keep their scroll offsets for when they are shown again
    this.positions.remember(this.sections());
    this.maximized = was === name ? null : name;
    const main = document.querySelector('main') as HTMLElement;
    main.classList.toggle('has-max', this.maximized !== null);
    this.splitters?.sync();
    for (const pane of PANES) {
      element(PANE_IDS[pane]).classList.toggle('maximized', this.maximized === pane);
      this.maximizeButton(pane);
    }
    element('layout-live').textContent = this.maximized ? `${NAMES[name]} maximized` : `${NAMES[name]} restored`;
    this.positions.restore();
    // the focus stays in the pane, which is the one that is on the screen
    this.focusPane(name);
    element(PANE_IDS[name]).scrollIntoView({ block: 'nearest' });
  }

  /** Put the page back after a maximized pane, when something needs the others. */
  private restoreMaximized(): void {
    if (this.maximized) this.toggleMaximized(this.maximized);
  }

  // ── the columns of the Bytes pane ──────────────────────────────────────────

  /** How many bytes are in a row of the Bytes pane (what the person chose). */
  private columns = loadColumns();

  /** Set up the button, the dialog and the saved number. */
  private columnsSetup(): void {
    this.applyColumns(false);
    const dialog = element<HTMLDialogElement>('columns-dialog');
    const input = element<HTMLInputElement>('columns-input');
    element('columns-button').addEventListener('click', () => this.openColumns());
    element('byte-colours').addEventListener('click', () => this.toggleByteColours());
    element('docs-toggle').addEventListener('click', () => this.toggleDocs());
    try {
      if (localStorage.getItem('doe.docs') === 'off') this.toggleDocs(false);
    } catch {
      // the descriptions are shown
    }
    try {
      if (localStorage.getItem('doe.byte-colours') === 'off') this.toggleByteColours(false);
    } catch {
      // the colours are on
    }
    element('columns-close').addEventListener('click', () => dialog.close());
    element('columns-cancel').addEventListener('click', () => dialog.close());
    element('columns-reset').addEventListener('click', () => {
      this.columns = DEFAULT_COLUMNS;
      this.applyColumns(true);
      dialog.close();
    });
    for (const quick of element('columns-quick').querySelectorAll<HTMLButtonElement>('button')) {
      quick.addEventListener('click', () => {
        input.value = quick.dataset.columns ?? String(DEFAULT_COLUMNS);
        element('columns-error').hidden = true;
        input.focus();
      });
    }
    input.addEventListener('input', () => {
      element('columns-error').hidden = true;
    });
    element<HTMLFormElement>('columns-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const problem = columnsError(input.value);
      const error = element('columns-error');
      if (problem !== null) {
        error.textContent = problem;
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      input.removeAttribute('aria-invalid');
      this.columns = parseColumns(input.value) ?? DEFAULT_COLUMNS;
      this.applyColumns(true);
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      input.removeAttribute('aria-invalid');
      element('columns-error').hidden = true;
    });
  }

  /** The index of which field owns each byte is made after the tree is shown, so that a big parse is not slowed by it. */
  private indexByteKinds(trace: TraceNode | null): void {
    const token = ++this.kindsRun;
    this.hex.setKinds(null);
    if (!trace) return;
    setTimeout(() => {
      if (token === this.kindsRun) this.hex.setKinds(buildByteKinds(trace));
    }, 0);
  }

  private kindsRun = 0;

  /** The descriptions of the fields of the result on show. */
  private docs: Docs | undefined;
  private docsShown = true;

  /** The key D and the button of the Parsed pane: the description of each field after its value, or not. Remembered. */
  private toggleDocs(on?: boolean): void {
    this.docsShown = on ?? !this.docsShown;
    element('docs-toggle').setAttribute('aria-pressed', String(this.docsShown));
    this.tree.setDocsShown(this.docsShown);
    this.showFieldDoc();
    try {
      if (this.docsShown) localStorage.removeItem('doe.docs');
      else localStorage.setItem('doe.docs', 'off');
    } catch {
      // for this page only
    }
  }

  /** The whole description of the selected field, under the tree. */
  private showFieldDoc(): void {
    const target = element('field-doc');
    const doc = this.selection ? this.tree.docAt(this.selection) : null;
    target.hidden = doc === null;
    target.textContent = doc ?? '';
  }

  /** The key b and the button of the Bytes pane: colour the bytes by the fields they belong to, or not. Remembered. */
  private toggleByteColours(on?: boolean): void {
    const next = on ?? element('byte-colours').getAttribute('aria-pressed') !== 'true';
    element('byte-colours').setAttribute('aria-pressed', String(next));
    this.hex.setColoured(next);
    try {
      if (next) localStorage.removeItem('doe.byte-colours');
      else localStorage.setItem('doe.byte-colours', 'off');
    } catch {
      // for this page only
    }
  }

  private openColumns(): void {
    const input = element<HTMLInputElement>('columns-input');
    input.value = String(this.columns);
    element('columns-error').hidden = true;
    element<HTMLDialogElement>('columns-dialog').showModal();
    input.focus();
    input.select();
  }

  /** Give the Bytes pane the number, keep it, and say so. */
  private applyColumns(announce: boolean): void {
    this.hex.setColumns(this.columns);
    saveColumns(this.columns);
    if (announce) element('layout-live').textContent = `Bytes pane: ${this.columns} ${this.columns === 1 ? 'column' : 'columns'}`;
  }

  /** The key x: it closes the focused pane, but not Schema (its button does), so that the key cannot close the editor by mistake. */
  private closeFocusedPane(): void {
    const pane = this.currentPane();
    if (pane === 'schema') {
      element('layout-live').textContent = 'x does not close the Schema pane: use its X button, or p';
      return;
    }
    this.setVisible(pane, false);
  }

  /** The list in the dialog of the panes: a check box for each, the state in words. */
  private panesList(): void {
    const list = element('panes-list');
    const rows = PANES.map((name) => {
      const item = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = this.isShown(name);
      box.dataset.pane = name;
      box.addEventListener('change', () => this.setVisible(name, box.checked));
      const state = document.createElement('span');
      state.className = 'state';
      state.textContent = this.isShown(name) ? 'shown' : 'closed';
      label.append(box, document.createTextNode(NAMES[name]), state);
      item.append(label);
      return item;
    });
    // keep the focus on the box that was changed
    const active = document.activeElement instanceof HTMLInputElement ? document.activeElement.dataset.pane : undefined;
    list.replaceChildren(...rows);
    if (active) list.querySelector<HTMLInputElement>(`input[data-pane="${active}"]`)?.focus();
  }

  private perform(action: Action): void {
    const click = (id: string): void => element(id).click();
    // while a pane is maximized the keys that go to the other panes do nothing, except the ones that name a pane: they
    // put the page back first (f and Esc put it back too)
    if (this.maximized && ['next-pane', 'previous-pane', 'pane-left', 'pane-down', 'pane-up', 'pane-right', 'move-left', 'move-down', 'move-up', 'move-right'].includes(action)) {
      element('layout-live').textContent = 'A pane is maximized: press f or Esc to restore the others';
      return;
    }
    const named: Partial<Record<Action, PaneName>> = { 'pane-schema': 'schema', 'pane-parsed': 'parsed', 'pane-bytes': 'bytes', 'pane-status': 'status' };
    if (this.maximized && named[action] && named[action] !== this.maximized) this.restoreMaximized();
    switch (action) {
      case 'help':
        void this.help.show();
        break;
      case 'keys':
        this.showKeys();
        break;
      case 'theme':
        element('theme-note').textContent = '';
        element<HTMLDialogElement>('theme-dialog').showModal();
        break;
      case 'open-file':
        click('open-input');
        break;
      case 'new-schema':
        this.newSchema();
        break;
      case 'open-schema':
        click('open-schema');
        break;
      case 'browse':
        click('browse');
        break;
      case 'imports':
        click('add-files');
        break;
      case 'detect':
        if (!element<HTMLButtonElement>('detect').disabled) click('detect');
        break;
      case 'save':
        this.openSave();
        break;
      case 'copy-as':
        this.openCopyAs();
        break;
      case 'follow':
        this.followPointer(this.selection);
        break;
      case 'next-difference':
        this.goToDifference(true);
        break;
      case 'previous-difference':
        this.goToDifference(false);
        break;
      case 'only-differences':
        this.toggleOnlyDifferences();
        break;
      case 'build':
        void this.build.toggle();
        break;
      case 'add-field':
        this.build.openAdd();
        break;
      case 'other-file':
        this.swapFiles();
        break;
      case 'compare-view':
        this.toggleCompareView();
        break;
      case 'match-by':
        this.openMatch();
        break;
      case 'jump-back':
        this.walkJumps(false);
        break;
      case 'jump-forward':
        this.walkJumps(true);
        break;
      case 'files':
        this.toggleFiles();
        break;
      case 'checksums':
        this.cycleChecksum(1);
        break;
      case 'checksums-back':
        this.cycleChecksum(-1);
        break;
      case 'markdown-view':
        if (!this.archive.toggleMarkdownView()) element('status').textContent = 'the selected file is not Markdown';
        break;
      case 'copy-checksums':
        this.archive.copyChecksums().then(
          (said) => {
            element('status').textContent = said ?? 'no checksums are shown: press m';
          },
          () => {
            element('status').textContent = 'the checksums could not be copied';
          },
        );
        break;
      case 'next-pane':
        this.cyclePane(1);
        break;
      case 'previous-pane':
        this.cyclePane(-1);
        break;
      case 'pane-left':
        this.movePane(-1, 0);
        break;
      case 'pane-down':
        this.movePane(0, 1);
        break;
      case 'pane-up':
        this.movePane(0, -1);
        break;
      case 'pane-right':
        this.movePane(1, 0);
        break;
      case 'move-left':
        this.moveBy(-1, 0);
        break;
      case 'move-down':
        this.moveBy(0, 1);
        break;
      case 'move-up':
        this.moveBy(0, -1);
        break;
      case 'move-right':
        this.moveBy(1, 0);
        break;
      case 'reset-layout':
        this.resetLayout();
        break;
      case 'search':
        this.searchPane();
        break;
      case 'goto':
        this.reveal('bytes');
        this.searches?.bytes.open('@');
        break;
      case 'auto':
        click('detect-auto');
        break;
      case 'radix':
        this.radixes.setGlobal(nextRadix(this.radixes.global));
        break;
      case 'cancel':
        click('cancel');
        break;
      case 'pane-schema':
        this.focusPane('schema');
        break;
      case 'pane-parsed':
        this.setVisible('parsed', true, true);
        this.focusPane('parsed');
        break;
      case 'pane-bytes':
        this.setVisible('bytes', true, true);
        this.focusPane('bytes');
        break;
      case 'pane-status':
        this.setVisible('status', true, true);
        this.focusPane('status');
        break;
      case 'maximize':
        this.toggleMaximized(this.currentPane());
        break;
      case 'close-pane':
        this.closeFocusedPane();
        break;
      case 'columns':
        this.openColumns();
        break;
      case 'byte-colours':
        this.toggleByteColours();
        break;
      case 'descriptions':
        this.toggleDocs();
        break;
      case 'move-pane':
        this.openPlaceDialog();
        break;
      case 'reload-types':
        if (this.local) void this.reloadLibraries(this.local);
        else element('status').textContent = 'this page is not served by doe --ide: there are no type libraries of this machine to read';
        break;
      case 'panes':
        this.panesList();
        element<HTMLDialogElement>('panes-dialog').showModal();
        break;
    }
  }

  private searchPane(): void {
    const pane = this.currentPane();
    if (pane === 'schema') this.editor.search();
    else this.searches?.[pane].open();
  }

  /** The list of the keys, with the ones that need something that is not there marked. */
  private showKeys(): void {
    const needs: Record<Needs, string> = { file: 'needs an open file', parsed: 'needs a parsed value', running: 'needs a parse that is running', filesystem: 'needs a file system (an archive) parsed', comparing: 'needs two files to compare (Compare with…)', building: 'needs build mode (B) on a schema that the builder wrote' };
    const rows = KEYS.map((entry) => {
      const missing = entry.needs && !this.available(entry.needs) ? needs[entry.needs] : '';
      const row = document.createElement('tr');
      if (missing) row.className = 'unavailable';
      const head = document.createElement('th');
      head.scope = 'row';
      const kbd = document.createElement('kbd');
      kbd.textContent = entry.key;
      head.append(kbd);
      const label = document.createElement('td');
      label.textContent = entry.label;
      const why = document.createElement('td');
      why.className = 'why';
      why.textContent = missing ? `not now: ${missing}` : '';
      row.append(head, label, why);
      return row;
    });
    element('keys-table').replaceChildren(...rows);
    element<HTMLDialogElement>('keys-dialog').showModal();
  }

  private parsedSearch(): SearchHandler {
    return {
      placeholder: 'name, type, value or description',
      find: (query, direction) => {
        if (!this.trace) return 'nothing is parsed';
        const found = findNode(this.trace, query, direction === 0 ? null : this.tree.current, direction === 0 ? 1 : direction, this.docsShown ? this.docs : undefined);
        if (!found) return 'no match';
        this.select(found.path, 'tree');
        this.tree.select(found.path, true);
        return `${found.count} ${found.count === 1 ? 'match' : 'matches'}`;
      },
      closed: () => undefined,
    };
  }

  private bytesSearch(): SearchHandler {
    return {
      placeholder: 'hex (de ad), text, or @offset (@#500 for decimal)',
      find: (query, direction) => {
        const source = this.hex.source;
        if (source.length === 0) return 'no file is open';
        const parsed = byteQuery(query);
        if (!parsed) return 'not an offset, hexadecimal bytes or text';
        const mark = (start: number, length: number): void => {
          this.byteFound = start;
          this.hex.setSelection({ first: start, end: start + length, startBit: start * 8, endBit: (start + length) * 8 });
          this.hex.reveal(start);
        };
        if (parsed.kind === 'offset') {
          if (parsed.offset >= source.length) return `past the end (${source.length.toString(16)} bytes)`;
          mark(parsed.offset, 1);
          return `offset ${parsed.offset.toString(16)}`;
        }
        const from = direction === 0 ? -1 : (this.byteFound ?? -1);
        const at = findPattern(source, parsed.pattern, from, direction === 0 ? 1 : direction);
        if (at === null) return 'not found';
        mark(at, parsed.pattern.length);
        return `at ${at.toString(16)}`;
      },
      closed: () => {
        this.byteFound = null;
      },
    };
  }

  private statusSearch(): SearchHandler {
    const lines = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#pane-status .problem, #pane-status #detect-report li')];
    return {
      placeholder: 'in the problems and the report',
      find: (query) => {
        const wanted = query.trim().toLowerCase();
        let shown = 0;
        for (const line of lines()) {
          const hit = line.textContent?.toLowerCase().includes(wanted) ?? false;
          line.classList.toggle('search-miss', !hit);
          if (hit) shown += 1;
        }
        return `${shown} of ${lines().length} shown`;
      },
      closed: () => {
        for (const line of lines()) line.classList.remove('search-miss');
      },
    };
  }

  // ── the controls ───────────────────────────────────────────────────────────

  private wire(): void {
    const input = (id: string, handler: (files: File[]) => void): void => {
      const control = element<HTMLInputElement>(id);
      control.addEventListener('change', () => {
        handler([...(control.files ?? [])]);
        control.value = '';
      });
    };
    element('browse').addEventListener('click', () => this.browseTypes());
    element('save-library').addEventListener('click', () => this.askLibrary({ mode: 'save', path: null }));
    for (const id of ['import-files', 'import-folder']) {
      element<HTMLInputElement>(id).addEventListener('change', (event) => void this.readImport([...((event.target as HTMLInputElement).files ?? [])]));
    }
    element('import-go').addEventListener('click', () => void this.importDone());
    element('import-cancel').addEventListener('click', () => element<HTMLDialogElement>('import-dialog').close());
    element('import-close').addEventListener('click', () => element<HTMLDialogElement>('import-dialog').close());
    element('library-name').addEventListener('input', () => this.libraryAsked());
    element('library-form').addEventListener('submit', (event) => {
      event.preventDefault();
      void this.libraryDone();
    });
    element('library-cancel').addEventListener('click', () => element<HTMLDialogElement>('library-dialog').close());
    element('library-close').addEventListener('click', () => element<HTMLDialogElement>('library-dialog').close());
    element('new-schema').addEventListener('click', () => this.newSchema());
    element('new-go').addEventListener('click', () => {
      element<HTMLDialogElement>('new-dialog').close();
      this.startNewSchema();
    });
    element('new-cancel').addEventListener('click', () => element<HTMLDialogElement>('new-dialog').close());
    element('new-close').addEventListener('click', () => element<HTMLDialogElement>('new-dialog').close());
    input('open-schema', (files) => void this.openSchema(files[0]));
    input('add-files', (files) => void this.addFiles(files));
    input('open-input', (files) => void this.openInput(files[0]));
    input('compare-input', (files) => void this.openOther(files[0]));
    element('compare-stop').addEventListener('click', () => this.stopComparing());
    element('compare-view').addEventListener('click', () => this.toggleCompareView());
    element('compare-match').addEventListener('click', () => this.openMatch());
    this.matchSetup();
    input('open-theme', (files) => void this.openTheme(files[0]));
    element<HTMLSelectElement>('theme').addEventListener('change', (event) => {
      this.themes.choose((event.target as HTMLSelectElement).value);
    });
    element('radix').addEventListener('click', () => this.perform('radix'));
    element('field-radix').addEventListener('click', () => {
      const key = this.selectedField();
      if (key === null) return;
      this.radixes.setField(key, nextFieldRadix(this.radixes.own(key)));
      this.persist();
    });
    element('cancel').addEventListener('click', () => {
      if (this.detection) this.detection.cancelled = true;
      this.client.cancel();
      this.abort?.abort();
    });
    element('detect').addEventListener('click', () => void this.detect(false));
    const auto = element<HTMLInputElement>('detect-auto');
    auto.checked = this.autoDetect();
    auto.addEventListener('change', () => {
      try {
        localStorage.setItem('doe.detect', auto.checked ? '1' : '0');
      } catch {
        // no storage: the choice is not remembered
      }
    });
    element('save').addEventListener('click', () => this.openSave());
    element('save-go').addEventListener('click', () => void this.save());
    element('save-cancel').addEventListener('click', () => element<HTMLDialogElement>('save-dialog').close());
    element('save-browse').addEventListener('click', () => void this.browseSave());
    for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="save-format"]')) radio.addEventListener('change', () => this.saveFormatChanged());

    window.addEventListener('dragover', (event) => event.preventDefault());
    window.addEventListener('drop', (event) => {
      event.preventDefault();
      void this.dropped([...(event.dataTransfer?.files ?? [])]);
    });
  }

  /** Schema files that are dropped are imports; anything else is the input. */
  private async dropped(files: File[]): Promise<void> {
    const schemas = files.filter((file) => isSchemaFile(file.name));
    const others = files.filter((file) => !isSchemaFile(file.name));
    if (schemas.length > 0) await this.addFiles(schemas);
    if (others[0]) await this.openInput(others[0]);
  }

  /** Start a new schema: at once when nothing would be lost, else after a question. */
  private newSchema(): void {
    const imports = this.ownImports();
    const main = this.mainText.trim() !== '' && (this.mainOrigin === 'typed' || this.mainOrigin === 'file' || this.mainOrigin === 'added');
    if (!main && imports === 0) {
      this.startNewSchema();
      return;
    }
    const lost = [main ? 'The text in the editor' : null, imports > 0 ? `${main ? 'the' : 'The'} ${imports} imported file${imports === 1 ? '' : 's'}` : null].filter((part) => part !== null).join(' and ');
    element('new-text').textContent = `${lost} will be discarded. This cannot be undone.`;
    element<HTMLDialogElement>('new-dialog').showModal();
  }

  /** How many imported files are the person's own (typed or added), which no library or gallery could give back. */
  private ownImports(): number {
    return [...this.files.keys()].filter((name) => {
      const origin = this.origins.get(name) ?? 'added';
      return origin !== 'gallery' && origin !== 'library' && origin !== 'bundled' && origin !== 'browser';
    }).length;
  }

  /** Empty the editor and forget the imports, the path, the type to parse with and the radix choices of fields. The opened file stays. */
  private startNewSchema(): void {
    this.touched = true;
    this.loadedType = null;
    this.applyWork({ schema: '', files: {}, path: 'main.ksy' });
    this.refreshNow();
    this.persist();
    this.say('Started a new schema');
    this.editor.focus();
  }

  // ── the library kept in the browser ────────────────────────────────────────

  /** What the library dialog is asking, while it is open. */
  private libraryAsk: { mode: 'save' | 'rename' | 'delete'; path: string | null } | null = null;

  /** Open a type of the library in the editor: to parse with it, or (`edit`) to change it, and save it again. */
  private useBrowserType(path: string, edit: boolean): void {
    const library = this.browserLibrary;
    const text = library?.get(path);
    if (!library || text === undefined) return;
    const files: Record<string, string> = {};
    for (const imported of library.importsOf(path)) files[imported] = library.get(imported) ?? '';
    this.touched = true;
    this.applyWork({
      schema: text,
      files,
      path,
      include_paths: [''],
      origin: edit ? 'typed' : 'browser',
      origins: Object.fromEntries(Object.keys(files).map((file) => [file, 'browser' as const])),
    });
    if (edit) this.libraryPath = path;
    this.refreshNow();
    this.persist();
  }

  // detection with the types of the library

  /** The types of the library as formats for detection, with their signatures, and what was found out about each (by library path). */
  private browserFormats: GalleryFormat[] = [];
  private browserSignatures = new Map<string, SignatureResponse>();
  /** The signatures that were read, by the file and what it imports, so that a library that did not change is not compiled again. */
  private readonly signatureCache = new Map<string, SignatureResponse>();
  private browserFormatsReady: Promise<void> = Promise.resolve();

  /** The library changed: read the signatures of its types again (the ones that did not change are kept). */
  private libraryChanged(): void {
    this.browserFormatsReady = this.browserFormatsReady.then(() => this.readBrowserFormats()).catch(() => undefined);
  }

  private async readBrowserFormats(): Promise<void> {
    const library = this.browserLibrary;
    const formats: GalleryFormat[] = [];
    const signatures = new Map<string, SignatureResponse>();
    for (const file of library?.list() ?? []) {
      if (!library) break;
      const imports = library.importsOf(file.path);
      const files = Object.fromEntries(imports.map((path) => [path, library.get(path) ?? '']));
      const key = [file.path, file.text, ...Object.values(files)].join('\u0000');
      let answer = this.signatureCache.get(key);
      if (!answer) {
        try {
          answer = await this.client.signature({ schema: file.text, files, path: file.path, include_paths: [''] });
        } catch {
          continue;
        }
        this.signatureCache.set(key, answer);
      }
      signatures.set(file.path, answer);
      if (!answer.ok) continue;
      const id = schemaId(file.text) ?? (file.path.split('/').pop() ?? file.path).replace(/\.(ya?ml|ksy)$/i, '');
      formats.push({
        path: `${BROWSER_BASE}${file.path}`,
        id,
        title: browserEntries([file], null)[0]?.doc ?? null,
        imports: imports.map((path) => `${BROWSER_BASE}${path}`),
        magic: answer.magic,
        alternatives: answer.alternatives,
        checks: answer.checks,
        informative: answer.informative,
        names: answer.names.length > 0 ? answer.names : [id.toLowerCase()],
        base: BROWSER_BASE,
      });
    }
    this.browserFormats = formats;
    this.browserSignatures = signatures;
  }

  private libraryFile(path: string): LibraryFile[] {
    const text = this.browserLibrary?.get(path);
    return text === undefined ? [] : [{ path, text }];
  }

  /** Write the files of the library to disk: a zip, or the files themselves (in folders, where the browser lets a folder be chosen). */
  private async exportLibrary(files: LibraryFile[], as: 'zip' | 'files'): Promise<void> {
    if (files.length === 0) {
      this.say('There are no types to export');
      return;
    }
    const count = `${files.length} file${files.length === 1 ? '' : 's'}`;
    if (as === 'zip') {
      this.downloadBytes('doe-types.zip', makeZip(files), 'application/zip');
      this.say(`Exported ${count} as doe-types.zip`);
      return;
    }
    const pick = (window as WindowWithPicker).showDirectoryPicker;
    if (typeof pick === 'function') {
      try {
        const root = await pick.call(window, { mode: 'readwrite' });
        for (const file of files) {
          const parts = file.path.split('/');
          const name = parts.pop() ?? file.path;
          let folder = root;
          for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true });
          const writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
          await writable.write(file.text);
          await writable.close();
        }
        this.say(`Exported ${count} to the folder, with their folders`);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) this.say(`Could not write the files: ${String(error)}`);
      }
      return;
    }
    // no folder to write to: each file is downloaded by its own name (the folders are in the zip only)
    for (const file of files) this.downloadText(file.path.split('/').pop() ?? file.path, file.text);
    this.say(`Exported ${count}, each by its file name: this browser cannot write folders, and a zip keeps them`);
  }

  private downloadBytes(name: string, bytes: Uint8Array, type: string): void {
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  // importing into the library

  private importing: ImportPlan | null = null;

  private openImport(): void {
    this.importing = null;
    element('import-plan').hidden = true;
    element('import-error').hidden = true;
    element<HTMLButtonElement>('import-go').disabled = true;
    for (const id of ['import-files', 'import-folder']) element<HTMLInputElement>(id).value = '';
    element<HTMLDialogElement>('import-dialog').showModal();
  }

  /** The files that were chosen: the files of a zip, and the other files by their names (a folder's by their paths in it). */
  private async readImport(files: File[]): Promise<void> {
    const library = this.browserLibrary;
    if (!library || files.length === 0) return;
    const error = element('import-error');
    error.hidden = true;
    const incoming: LibraryFile[] = [];
    try {
      for (const file of files) {
        if (/\.zip$/i.test(file.name)) {
          incoming.push(...(await readZip(new Uint8Array(await file.arrayBuffer()))));
        } else if (file.size <= ZIP_LIMITS.file) {
          const inFolder = file.webkitRelativePath.split('/').slice(1).join('/');
          incoming.push({ path: inFolder === '' ? file.name : inFolder, text: await file.text() });
        }
      }
    } catch (failure) {
      this.importing = null;
      element('import-plan').hidden = true;
      element<HTMLButtonElement>('import-go').disabled = true;
      error.textContent = failure instanceof Error ? failure.message : String(failure);
      error.hidden = false;
      return;
    }
    const plan = planImport(incoming, library);
    this.importing = plan;
    const from = files.length === 1 ? (files[0]?.name ?? 'the file') : `${files.length} files`;
    const total = plan.add.length + plan.clash.length;
    const parts = [`From ${from}: ${total} schema file${total === 1 ? '' : 's'} (.yaml, .yml, .ksy)`];
    if (plan.ignored > 0) parts.push(`${plan.ignored} other file${plan.ignored === 1 ? ' was' : 's were'} left out (not a schema file, or a name that the library cannot have)`);
    element('import-summary').textContent = `${parts.join('; ')}. ${plan.add.length} new${plan.clash.length > 0 ? `, ${plan.clash.length} with a path that is in the library already` : ''}.`;
    element('import-conflict').hidden = plan.clash.length === 0;
    element('import-conflict-text').textContent = `${plan.clash.length} ${plan.clash.length === 1 ? 'path is' : 'paths are'} in the library already (${plan.clash
      .slice(0, 4)
      .map((file) => file.path)
      .join(', ')}${plan.clash.length > 4 ? ', …' : ''}):`;
    element('import-plan').hidden = false;
    element<HTMLButtonElement>('import-go').disabled = total === 0;
  }

  private async importDone(): Promise<void> {
    const plan = this.importing;
    const library = this.browserLibrary;
    if (!plan || !library) return;
    const choice = document.querySelector<HTMLInputElement>('input[name="import-conflict"]:checked')?.value;
    const result = await applyImport(plan, choice === 'both' || choice === 'skip' ? choice : 'replace', library);
    this.importing = null;
    this.libraryChanged();
    element<HTMLDialogElement>('import-dialog').close();
    this.refreshBrowser();
    const said = [`${result.added} added`, `${result.replaced} replaced`, `${result.renamed} saved under another name`, `${result.skipped} skipped`].filter((text) => !text.startsWith('0 '));
    const rows = listing(this.found, this.schemaPath, this.mainOrigin, this.files, this.origins, this.diagnostics.length).rows;
    const hiding = this.typeEntries(rows, null).filter((entry) => entry.source === 'browser' && (entry.hides?.length ?? 0) > 0).length;
    this.say(`Imported to the browser library: ${said.join(', ') || 'nothing'}${hiding > 0 ? `; ${hiding} browser type${hiding === 1 ? '' : 's'} now hide${hiding === 1 ? 's' : ''} built-in types` : ''}`);
  }

  /** The paths that the built-in sources have a type of this id at, as the list shows them. */
  private builtInWith(id: string): string[] {
    const found: string[] = [];
    for (const format of this.gallery?.formats ?? []) if (format.id === id) found.push(`${format.path} (${SOURCE_NAMES[format.bundled ? 'bundled' : 'gallery']})`);
    for (const type of this.localTypes) if (type.id === id) found.push(`${type.path.split(/[\\/]/).slice(-2).join('/')} (${SOURCE_NAMES.library})`);
    return found;
  }

  /** The imports of the main schema that are the person's own, which are saved with it. */
  private ownImportNames(): string[] {
    return [...this.files.keys()].filter((name) => {
      const origin = this.origins.get(name) ?? 'added';
      return origin === 'typed' || origin === 'file' || origin === 'added';
    });
  }

  private askLibrary(ask: { mode: 'save' | 'rename' | 'delete'; path: string | null }): void {
    if (!this.browserLibrary) return;
    if (ask.mode === 'save' && this.noSchema()) {
      this.say('There is no schema to save: the editor is empty');
      return;
    }
    this.libraryAsk = ask;
    const title = { save: 'Save to the browser library', rename: 'Rename in the browser library', delete: 'Delete from the browser library' }[ask.mode];
    element('library-title').textContent = title;
    const stem = (path: string): string => path.replace(/\.(ya?ml|ksy)$/i, '');
    const name = element<HTMLInputElement>('library-name');
    element('library-name-box').hidden = ask.mode === 'delete';
    if (ask.mode === 'save') {
      const own = this.ownImportNames();
      name.value = this.libraryPath ? stem(this.libraryPath) : (schemaId(this.mainText) ?? stem(this.schemaPath.split('/').pop() ?? 'schema'));
      element('library-imports-box').hidden = own.length === 0;
      element<HTMLInputElement>('library-imports').checked = true;
      element('library-imports-text').textContent = `Also save the ${own.length} import${own.length === 1 ? '' : 's'} used (${own.join(', ')})`;
    } else {
      element('library-imports-box').hidden = true;
      name.value = ask.path ? stem(ask.path) : '';
    }
    element('library-error').hidden = true;
    this.libraryAsked();
    element<HTMLDialogElement>('library-dialog').showModal();
    if (ask.mode !== 'delete') {
      name.focus();
      name.select();
    }
  }

  /** The text and the button of the library dialog, for the name that is typed now. */
  private libraryAsked(): void {
    const ask = this.libraryAsk;
    const library = this.browserLibrary;
    if (!ask || !library) return;
    const typed = element<HTMLInputElement>('library-name').value.trim();
    const path = fileNameOf(typed);
    const text = element('library-text');
    const go = element<HTMLButtonElement>('library-go');
    text.classList.remove('warn');
    if (ask.mode === 'delete') {
      text.textContent = `${ask.path ?? ''} will be taken out of the browser library. This cannot be undone.`;
      go.textContent = 'Delete';
      return;
    }
    const exists = typed !== '' && library.has(path) && path !== (ask.mode === 'rename' ? ask.path : this.libraryPath);
    const notes: string[] = [];
    if (ask.mode === 'save') {
      const id = schemaId(this.mainText);
      const hidden = id ? this.builtInWith(id) : [];
      if (hidden.length > 0) notes.push(`The id ${id ?? ''} hides ${hidden.join(', ')}.`);
      if (exists) notes.push(`A type named ${typed} is in the library already.`);
      text.textContent = notes.length > 0 ? notes.join(' ') : 'Stored in this browser only.';
      text.classList.toggle('warn', exists);
      go.textContent = exists ? 'Replace' : 'Save';
    } else {
      text.textContent = exists ? `A type named ${typed} is in the library already.` : 'Folders are written with slashes: team/png.';
      text.classList.toggle('warn', exists);
      go.textContent = 'Rename';
      go.disabled = exists;
    }
    if (ask.mode === 'save') go.disabled = false;
  }

  /** The library dialog was submitted. */
  private async libraryDone(): Promise<void> {
    const ask = this.libraryAsk;
    const library = this.browserLibrary;
    if (!ask || !library) return;
    const error = element('library-error');
    const fail = (message: string): void => {
      error.textContent = message;
      error.hidden = false;
    };
    if (ask.mode === 'delete') {
      if (ask.path) await library.remove(ask.path);
      if (this.libraryPath === ask.path) this.libraryPath = null;
      this.libraryChanged();
      element<HTMLDialogElement>('library-dialog').close();
      this.refreshBrowser();
      this.say(`${ask.path ?? 'The type'} was taken out of the browser library`);
      return;
    }
    const typed = element<HTMLInputElement>('library-name').value.trim();
    if (!validName(typed.replace(/\.(ya?ml|ksy)$/i, ''))) {
      fail('The name has letters, digits, _ . and -, in folders separated by slashes, and each part starts with a letter, digit or _.');
      return;
    }
    const path = fileNameOf(typed);
    if (ask.mode === 'rename') {
      if (ask.path && path !== ask.path) {
        await library.rename(ask.path, path);
        if (this.libraryPath === ask.path) this.libraryPath = path;
      }
      this.libraryChanged();
      element<HTMLDialogElement>('library-dialog').close();
      this.refreshBrowser();
      return;
    }
    await library.put(path, this.mainText);
    const imports = element<HTMLInputElement>('library-imports').checked ? this.ownImportNames() : [];
    for (const name of imports) await library.put(name, this.files.get(name) ?? '');
    this.libraryPath = path;
    this.libraryChanged();
    element<HTMLDialogElement>('library-dialog').close();
    this.refreshBrowser();
    if (!library.persistent) {
      this.alerts.report([
        { severity: 'warning', kind: 'request', message: 'This browser is not keeping the library (a private window, or storage is blocked or full): it lasts until the page is closed or reloaded.', position: null },
      ]);
    }
    const count = imports.length > 0 ? ` with ${imports.length} import${imports.length === 1 ? '' : 's'}` : '';
    this.say(`Saved ${path}${count} to the browser library${library.persistent ? '' : ' (kept until the page is closed: this browser is not storing it)'}`, 'Library');
    this.persist();
  }

  /** When the type in use is a browser type that has the id of a built-in one, the status says so. */
  private shadowNote(id: string | null): string | null {
    if (!id || !this.browserLibrary || this.mainOrigin !== 'browser') return null;
    const hidden = this.builtInWith(id);
    return hidden.length > 0 ? `${this.schemaPath} (browser library) hides ${hidden.join(', ')}` : null;
  }

  async openSchema(file: File | undefined): Promise<void> {
    if (!file) return;
    this.schemaPath = file.name;
    this.mainOrigin = 'file';
    this.parseType = null;
    this.found = null;
    this.setMain(await file.text());
    this.refreshNow();
  }

  async addFiles(files: File[]): Promise<void> {
    for (const file of files) {
      this.files.set(file.name, await file.text());
      this.origins.set(file.name, 'added');
    }
    this.showFiles();
    this.refreshNow();
  }

  async openInput(file: File | undefined): Promise<void> {
    if (!file) return;
    const refusal = checkSize(file.size);
    if (refusal) {
      this.notice = { severity: 'error', kind: 'input', message: refusal, position: null };
      this.refreshNow();
      return;
    }
    this.notice = null;
    this.selection = null;
    // a new file starts a new log
    this.logView.clear();
    this.alerts.forgetLogged();
    this.actionName = 'Open';
    this.setInput(new Uint8Array(await file.arrayBuffer()), file.name);
    this.logView.add('info', `opened ${file.name}, ${file.size} bytes`, 'Open');
    if (this.autoDetect() && this.noSchema()) {
      // nothing is in the editor: no use trying it
      void this.detect(false);
      return;
    }
    this.detectIfItFails = this.autoDetect();
    this.refreshNow();
  }

  /** Whether there is no schema yet: the editor is empty and nothing is imported. */
  /** What the language is, once the worker has said (it does not depend on a schema). */
  private language: LanguageResponse | null = null;

  /** The names that an `imports:` can take: the files of the page, the library of this machine and the gallery. */
  private importable(): string[] {
    const names = new Set<string>();
    for (const path of this.files.keys()) names.add(path.replace(/\.ksy$/, ''));
    for (const type of this.localTypes) names.add(type.id);
    for (const format of this.gallery?.formats ?? []) names.add(format.id);
    names.delete(this.schemaPath.replace(/\.ksy$/, ''));
    return [...names].sort();
  }

  private noSchema(): boolean {
    return this.mainText.trim() === '' && this.files.size === 0;
  }

  // ── the browser of types ───────────────────────────────────────────────────

  /** Open the list of every type that can be used: the open schemas, this machine's library, doe's own library and the gallery. */
  private browseTypes(): void {
    const rows = listing(this.found, this.schemaPath, this.mainOrigin, this.files, this.origins, this.diagnostics.length).rows;
    const current = this.mainOrigin === 'gallery' || this.mainOrigin === 'bundled' ? this.schemaPath : null;
    const entries = this.typeEntries(rows, current);
    this.showStorage();
    this.browser.open(entries);
    void this.readSignatures(entries);
  }

  /** Every type that can be used, with the built-in ones that a type of the browser library hides marked. */
  private typeEntries(rows: ReturnType<typeof listing>['rows'], current: string | null): Entry[] {
    return markShadows([
      ...openEntries(rows, this.parseType),
      ...browserEntries(this.browserLibrary?.list() ?? [], this.mainOrigin === 'browser' || this.libraryPath !== null ? (this.libraryPath ?? this.schemaPath) : null),
      ...libraryEntries(this.localTypes).map((entry) => ({ ...entry, current: this.mainOrigin === 'library' && entry.path === this.schemaPath })),
      ...galleryEntries(this.gallery?.formats ?? [], current),
    ]);
  }

  /** Show the list again after the library changed, in the dialog that is open. */
  private refreshBrowser(): void {
    if (!this.browser.isOpen) return;
    const rows = listing(this.found, this.schemaPath, this.mainOrigin, this.files, this.origins, this.diagnostics.length).rows;
    const current = this.mainOrigin === 'gallery' || this.mainOrigin === 'bundled' ? this.schemaPath : null;
    this.showStorage();
    this.browser.refresh(this.typeEntries(rows, current));
  }

  /** Say in the list when the browser is not keeping the library. */
  private showStorage(): void {
    const library = this.browserLibrary;
    element('browse-storage').textContent =
      library && !library.persistent
        ? 'This browser is not keeping the library (a private window, or storage is blocked or full). It lasts until the page is closed or reloaded.'
        : '';
  }

  /** Find out what the open and library types start with, a few at a time, and show it as it comes. */
  private async readSignatures(entries: Entry[]): Promise<void> {
    const changed = (): void => {
      if (this.browser.isOpen) this.browser.refresh(entries);
    };
    const own = entries.filter((e) => e.source === 'browser');
    if (own.length > 0) {
      await this.browserFormatsReady;
      for (const entry of own) {
        const answer = this.browserSignatures.get(entry.path);
        entry.magic = answer?.ok ? answer.magic : [];
        entry.alternatives = answer?.ok ? answer.alternatives : [];
        entry.checks = answer?.ok ? answer.checks : 0;
        entry.informative = answer?.ok ? answer.informative : false;
        if (answer?.ok) entry.names = [...new Set([...entry.names, ...answer.names])];
        entry.compileError = answer && !answer.ok ? (answer.diagnostics[0]?.message ?? 'the schema does not compile') : null;
      }
      changed();
    }
    const library = entries.filter((e) => e.source === 'library');
    const fromLibrary = this.local && library.length > 0 ? this.local.signatures().catch(() => []) : Promise.resolve([]);
    for (const entry of entries.filter((e) => e.source === 'open')) {
      if (!this.browser.isOpen) return;
      try {
        const answer = await this.client.signature({ ...this.request(), type: entry.id });
        entry.magic = answer.ok ? answer.magic : [];
        entry.alternatives = answer.ok ? answer.alternatives : [];
        entry.checks = answer.ok ? answer.checks : 0;
        entry.informative = answer.ok ? answer.informative : false;
        entry.names = [...new Set([...entry.names, ...answer.names])];
        entry.compileError = answer.ok ? null : (answer.diagnostics[0]?.message ?? 'the schema does not compile');
      } catch {
        entry.magic = [];
      }
      changed();
    }
    const signatures = await fromLibrary;
    for (const entry of library) {
      const known = signatures.find((s) => s.path === entry.path);
      entry.magic = known?.magic ?? [];
      entry.alternatives = known?.alternatives ?? [];
      entry.checks = known?.checks ?? 0;
      entry.informative = known?.informative ?? false;
      entry.names = known?.names ?? entry.names;
      entry.compileError = known?.error ?? null;
    }
    changed();
  }

  /** Put the entries in the order in which the library would try them on the opened file. */
  private async rankEntries(entries: readonly Entry[]): Promise<Ranking | null> {
    if (!this.canDetect()) return null;
    try {
      if (this.serverInput && this.local) this.client.setInput(await this.local.range(0, 64 * 1024));
      const sources = entries.map((e) => ({ name: e.id, magic: e.magic ?? [], alternatives: e.alternatives ?? [], checks: e.checks ?? 0, informative: e.informative ?? false, names: e.names }));
      const answer = await this.client.order(sources, this.inputName, false);
      return answer.ok ? { order: answer.order, excluded: answer.excluded } : null;
    } catch {
      return null;
    }
  }

  /** A type was chosen in the browser. */
  private async pickEntry(entry: Entry): Promise<void> {
    if (entry.source === 'open') {
      this.chooseType(entry.id);
    } else if (entry.source === 'browser') {
      this.useBrowserType(entry.path, false);
    } else if (entry.source === 'library' && this.local) {
      await this.openType(this.local, entry.path);
    } else if (entry.source === 'gallery' || entry.source === 'bundled') {
      const format = this.gallery?.formats.find((f) => f.path === entry.path);
      if (format) await this.openGallery(format);
    }
  }

  /** The text of the schema of an entry, to read. */
  private async entryText(entry: Entry): Promise<string> {
    if (entry.source === 'open') {
      const text = entry.path === this.schemaPath ? (this.active === null ? this.editor.text : this.mainText) : this.files.get(entry.path);
      if (text === undefined) throw new Error('the schema is not open any more');
      return text;
    }
    if (entry.source === 'browser') {
      const text = this.browserLibrary?.get(entry.path);
      if (text === undefined) throw new Error('the type is not in the library any more');
      return text;
    }
    if (entry.source === 'library') {
      if (!this.local) throw new Error('there is no library on this machine');
      return (await this.local.schema(entry.path)).text;
    }
    return this.fetchGallery(entry.path);
  }

  /** The list of the open schemas and the choice of the type. */
  private showFiles(): void {
    const found = listing(this.found, this.schemaPath, this.mainOrigin, this.files, this.origins, this.diagnostics.length);
    this.schemas.show(found, this.active ?? this.schemaPath, this.parseType);
    element('editing').textContent = this.active === null ? this.schemaPath : `${this.active} (an import)`;
    const id = parsedAs(this.parseType, found.rows, this.lastId, !this.noSchema());
    const parsed = element('parsed-as');
    parsed.textContent = id;
    parsed.title = id ? `the file is parsed as ${id}` : '';
  }

  /** The editor changed: the text belongs to the file that is shown. */
  private edited(): void {
    if (this.switching) return;
    this.touched = true;
    const text = this.editor.text;
    if (this.active === null) this.mainText = text;
    else this.files.set(this.active, text);
    this.later();
  }

  /** Show a schema of the list in the editor. */
  private showFile(path: string): void {
    const main = path === this.schemaPath;
    const text = main ? this.mainText : this.files.get(path);
    if (text === undefined) return;
    this.active = main ? null : path;
    const origin = main ? this.mainOrigin : (this.origins.get(path) ?? 'added');
    this.switching = true;
    this.editor.setText(text);
    this.switching = false;
    this.editor.setReadOnly(!editable(origin, main));
    this.showFiles();
    this.showMarks();
  }

  /** Underline the problems of the schema that is shown. */
  private showMarks(): void {
    if (this.active === null) this.editor.showDiagnostics(this.diagnostics);
    else {
      const error = this.found?.schemas.find((info) => info.path === this.active)?.error;
      this.editor.showDiagnostics(error ? [error] : []);
    }
  }

  private removeFile(path: string): void {
    if (this.active === path) this.showFile(this.schemaPath);
    this.files.delete(path);
    this.origins.delete(path);
    this.showFiles();
    this.refresh();
  }

  /** A schema that was fetched becomes the person's own, to edit. */
  private copyFile(path: string): void {
    this.origins.set(path, 'added');
    this.showFile(path);
    this.persist();
  }

  private chooseType(type: string): void {
    this.parseType = type === '' ? null : type;
    this.refreshNow();
  }

  /** Ask which schemas the request is made of, and show them. A newer run replaces this one's answer. */
  private inspect(request: Request, mine: number): void {
    this.client.inspect(request).then(
      (found) => {
        if (mine !== this.generation) return;
        this.found = found;
        // a type that is no longer there is dropped, once, and the run is repeated
        const rows = listing(found, this.schemaPath, this.mainOrigin, this.files, this.origins, 0).rows;
        const readable = found.ok && found.schemas.every((info) => !info.error);
        if (this.parseType && readable && !isKnownType(rows, this.parseType)) {
          this.parseType = null;
          this.refreshNow();
          return;
        }
        this.showFiles();
        this.showMarks();
      },
      () => {
        // no list this time: the page keeps the last one
      },
    );
  }

  // ── the work ───────────────────────────────────────────────────────────────

  /** Check again once the schema has been left alone for a moment. */
  private later(): void {
    clearTimeout(this.timer);
    // a run that the pause starts is from typing: its problems are in the editor and the Status pane, and do not pop up
    this.typed = true;
    this.timer = setTimeout(() => this.refresh(), PAUSE_MS);
  }

  private refreshNow(): void {
    clearTimeout(this.timer);
    this.typed = false;
    this.refresh();
  }

  private request(): Request {
    const request: Request = { schema: this.mainText, files: Object.fromEntries(this.files), path: this.schemaPath };
    if (this.includePaths) request.include_paths = this.includePaths;
    if (this.parseType) request.type = this.parseType;
    return request;
  }

  /** Run the schema on the input. Only the newest run shows its result. */
  private refresh(): void {
    const mine = ++this.generation;
    // what started this run: an action (its problems pop up), or typing
    const byAction = !this.typed;
    this.typed = false;
    void this.build.read();
    if (this.noSchema()) {
      this.refreshEmpty();
      return;
    }
    const cancel = element('cancel');
    cancel.hidden = false;
    element('status').textContent = 'parsing…';
    const request = this.request();
    this.persist();
    element<HTMLButtonElement>('save').disabled = true;
    this.abort?.abort();
    this.abort = null;
    let run: Promise<ParseResponse>;
    if (this.serverInput && this.local) {
      // The file is read by the server, as large as it is. A new run drops
      // this one's answer; the server finishes it, and answers "busy" to
      // anything that comes meanwhile, which is said and retried below.
      const abort = new AbortController();
      this.abort = abort;
      this.client.cancel();
      run = this.local.parse(request, abort.signal);
    } else if (this.bytes) run = this.client.parse(request);
    else run = this.client.check(request).then((checked) => ({ ...checked, value: null, trace: null, error: null, problems: [] }));
    run.then(
      (response) => {
        if (mine !== this.generation) return;
        cancel.hidden = true;
        element<HTMLButtonElement>('save').disabled = !(response.ok && (this.bytes || this.serverInput));
        this.show(response, byAction);
        this.inspect(request, mine);
        this.runCompare(request, mine, response);
      },
      (error: unknown) => {
        // Ended by a newer run: that one will show.
        if (mine !== this.generation) return;
        if (error instanceof Error && error.message.includes('already running')) {
          // The server is still on an earlier run of the same file.
          setTimeout(() => {
            if (mine !== this.generation) return;
            this.typed = !byAction;
            this.refresh();
          }, 500);
          return;
        }
        cancel.hidden = true;
        this.ended(error, byAction);
      },
    );
  }

  /** Nothing to run: there is no schema. That is not a mistake, so there is no problem to show. */
  private refreshEmpty(): void {
    element('cancel').hidden = true;
    this.persist();
    element<HTMLButtonElement>('save').disabled = true;
    this.abort?.abort();
    this.abort = null;
    this.client.cancel();
    this.found = null;
    this.show({ ok: true, id: '', diagnostics: [], value: null, trace: null, error: null, problems: [] });
    const size = this.serverInput?.size ?? this.bytes?.length;
    const file = this.inputName && size !== undefined ? `${this.inputName}, ${size} bytes` : 'no file opened';
    element('status').textContent = `${file} · type a schema, open one, or pick a type`;
  }

  /** Errors that an action caused outside a parse: in the list of the Status pane, and popped up. */
  private raise(items: Diagnostic[]): void {
    this.problems.show(items);
    this.alerts.report(items);
  }

  /** A run that gave no answer: the page keeps what it showed, and says why. */
  private ended(error: unknown, byAction = true): void {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    const message = aborted ? 'the parse was cancelled' : error instanceof CallEnded ? (error.reason === 'timeout' ? `Stopped: ${error.message}.` : error.message) : `doe stopped: ${String(error)}`;
    const stopped: Diagnostic[] = [{ severity: 'error', kind: 'input', message, position: null }];
    this.problems.show(stopped);
    // a run that a person cancelled is not an error to be told about
    if (byAction && !aborted && !(error instanceof CallEnded && error.reason === 'cancelled')) this.alerts.report(stopped);
    element('status').textContent = aborted || (error instanceof CallEnded && error.reason === 'cancelled') ? 'cancelled' : 'stopped';
  }

  private show(response: ParseResponse, byAction = false): void {
    // a comparison is of the parse that was made: the marks come back when this one is compared
    if (this.comparison) {
      this.comparison = null;
      this.tree.setGhosts([]);
      this.hex.setChanged([]);
    }
    const problems: Diagnostic[] = [...response.diagnostics];
    if (response.error) {
      // the message that names the byte and the field says what the error said, and more
      const failure = response.failure;
      problems.push(failure ? { ...response.error, message: failure.message } : response.error);
      for (const suggestion of failure?.suggestions ?? []) {
        problems.push({ severity: 'error', kind: 'fix', message: `${suggestion.text}: click to try`, position: null, fix: suggestion.schema });
      }
    }
    problems.push(...response.problems);
    if (this.notice) problems.push(this.notice);
    this.diagnostics = response.diagnostics;
    this.lastId = response.id;
    this.problems.show(problems);
    // what went wrong because of an action pops up, whatever the layout is, and the Status pane is left as it is; what
    // typing made is in the editor and the list only. A problem that has gone can come back as news.
    this.alerts.settle(problems);
    if (byAction) this.alerts.report(problems);
    this.actionName = 'Action';
    this.trace = response.trace;
    this.value = response.value;
    element<HTMLButtonElement>('copy-as-button').disabled = !response.trace;
    this.docs = response.docs;
    this.tree.setTrace(response.trace, response.docs);
    this.indexByteKinds(response.trace);
    this.showArchive(response.filesystem);
    // The selection stays on a node that is still there with the same name.
    if (this.selection && this.trace) {
      const same = pathName(this.trace, this.selection) === this.selectionName;
      if (!same || !nodeAt(this.trace, this.selection)) this.selection = null;
    } else this.selection = null;
    this.select(this.selection, 'none');
    // a parse that broke: the failed field, and the bytes at it, when nothing else is selected
    if (response.failure && !this.selection && this.trace) {
      const failed = this.pathToFailure(this.trace);
      if (failed) this.select(failed, 'tree');
    }
    this.status(response, problems.length);
    this.showFiles();
    this.showMarks();
    if (this.detectIfItFails && (!response.ok || response.error)) void this.detect(false);
    this.detectIfItFails = false;
  }

  /** The builder of the schema from the bytes of the file. */
  private readonly build: BuildMode;

  private selectionName = '';

  private select(path: Path | null, from: 'tree' | 'hex' | 'files' | 'none'): void {
    this.selection = path;
    const node = path && this.trace ? nodeAt(this.trace, path) : null;
    this.selectionName = path && this.trace ? pathName(this.trace, path) : '';
    // a row of what only the other file has is selected too (it has no node)
    this.tree.select(node || (path?.some((i) => i >= GHOST_BASE) ?? false) ? path : null, from !== 'tree');
    if (from !== 'files') this.archive.syncSelection(node ? path : null);
    const range = node && !node.processed ? byteRange(node) : null;
    if (node && range && node.start !== null && node.end !== null) {
      this.hex.setSelection({ first: range.first, end: range.end, startBit: node.start, endBit: node.end });
      if (from === 'tree' || from === 'files') this.hex.reveal(range.first);
    } else this.hex.setSelection(null);
    this.showSelection(node);
    this.syncOther();
    this.showFieldRadix();
    this.showFieldDoc();
  }

  /** The name under which the radix of the selected field is kept, when it is an integer. */
  private selectedField(): string | null {
    const node = this.selection && this.trace ? nodeAt(this.trace, this.selection) : null;
    return node?.integer && this.selection ? this.tree.fieldAt(this.selection) : null;
  }

  /** The button of the radix of all integers: the prefix of the radix, and what a click does. */
  private showRadix(): void {
    const radix = radixInfo(this.radixes.global);
    const next = radixInfo(nextRadix(radix.id));
    const button = element('radix');
    button.textContent = radix.label;
    button.dataset.radix = radix.id;
    button.setAttribute('aria-label', `Integers are shown in ${radix.name}; click for ${next.name}`);
    button.setAttribute('aria-keyshortcuts', 'r');
    button.title = `How integers are written: ${radix.name}. Click for ${next.name} (r)`;
  }

  /** Show the button of the radix of the selected field, only when it is an integer. */
  private showFieldRadix(): void {
    this.showRadix();
    const key = this.selectedField();
    const button = element('field-radix');
    button.hidden = key === null;
    if (key === null) return;
    const own = this.radixes.own(key);
    const next = nextFieldRadix(own);
    button.textContent = `◇ ${own === null ? '—' : radixInfo(own).label}`;
    button.dataset.radix = own ?? '';
    const now = own === null ? 'as above (the radix of all integers)' : radixInfo(own).name;
    const then = next === null ? 'as above' : radixInfo(next).name;
    button.setAttribute('aria-label', `This field is written in ${now}; click for ${then}`);
    button.title = `Write this field, in every element and every parse of this schema, in a radix of its own: ${now}. Click for ${then}`;
  }

  private pickByte(byte: number): void {
    if (this.build.pick(byte)) return;
    if (!this.trace) return;
    this.select(findByte(this.trace, byte), 'hex');
  }

  private pickProblem(item: Diagnostic): void {
    if (item.kind === 'fix' && item.fix !== undefined) {
      // the text of the main schema with the change, as one edit that can be undone
      if (this.active !== null) this.showFile(this.schemaPath);
      this.editor.setText(item.fix);
      return;
    }
    if (item.position) {
      // the position is in the main schema
      if (this.active !== null) this.showFile(this.schemaPath);
      this.editor.reveal(item.position);
    }
    else if (item.kind === 'text' && this.trace) {
      const found = pathOfProblem(this.trace, item.message);
      if (found) this.select(found, 'tree');
    } else if (item.kind === 'parse' && this.trace) {
      const failed = this.pathToFailure(this.trace);
      if (failed) this.select(failed, 'tree');
    }
  }

  private pathToFailure(node: TraceNode, path: number[] = []): Path | null {
    if (node.failed) return path;
    for (const [index, child] of node.children.entries()) {
      const found = this.pathToFailure(child, [...path, index]);
      if (found) return found;
    }
    return null;
  }

  private status(response: ParseResponse, problems: number): void {
    const parts: string[] = [];
    if (!this.inputName) parts.push(this.lastInputName ? `open ${this.lastInputName} again` : 'no file opened');
    const size = this.serverInput?.size ?? this.bytes?.length;
    if (this.inputName && size !== undefined) parts.push(`${this.inputName}, ${size} bytes${this.serverInput ? ' (on this machine)' : ''}${this.layers.length > 1 ? ` (layer ${this.layerIndex + 1} of ${this.layers.length}: ${describeLayers(this.layers)})` : ''}`);
    parts.push(response.diagnostics.length > 0 ? 'the schema has problems' : response.ok ? `parsed as ${this.parseType ?? response.id ?? '?'}` : problems > 0 ? 'the parse failed' : 'ok');
    const shadow = this.parseType === null ? this.shadowNote(response.id) : null;
    if (shadow) parts.push(shadow);
    element('status').textContent = parts.join(' · ');
  }

  private showSelection(node: TraceNode | null): void {
    const target = element('selection');
    if (!node) {
      target.textContent = '';
      return;
    }
    const range = describeRange(node);
    const note = node.processed ? ' (in transformed bytes, not the input)' : '';
    const other = this.comparison ? ` · ${this.otherLetter()}: ${this.otherNode(this.selection)?.summary ?? (this.otherNode(this.selection) ? '(not a single value)' : 'nothing like it')}` : '';
    target.textContent = `${this.selectionName}${range ? ` · ${range}` : ''}${note}${other}`;
  }

  // ── comparing two files ────────────────────────────────────────────────────

  /** The second file of a comparison. It is parsed with the schema of the first, and the two are compared by field. */
  private other: { bytes: Uint8Array; name: string } | null = null;
  /** How the two differ, once the page has the answer. */
  private comparison: CompareResponse | null = null;
  /** The tree of the second file, when the two are side by side. */
  private treeOther: TreeView | null = null;
  /** Whether the file that is shown is the second one that was opened (`V` swaps them). */
  private swappedFiles = false;
  private onlyDiffs = false;
  private sideBySide = ((): boolean => {
    try {
      return localStorage.getItem('doe.compare-view') === 'side-by-side';
    } catch {
      return false;
    }
  })();

  /** The letter of the file that is shown, and of the other one. */
  private thisLetter(): string {
    return this.swappedFiles ? 'B' : 'A';
  }

  private otherLetter(): string {
    return this.swappedFiles ? 'A' : 'B';
  }

  private async openOther(file: File | undefined): Promise<void> {
    if (!file) return;
    if (this.serverInput) {
      element('status').textContent = 'comparing needs a file that is open in the page, not one that this machine reads';
      return;
    }
    const problem = checkSize(file.size);
    if (problem) {
      element('status').textContent = problem;
      return;
    }
    this.other = { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name };
    this.swappedFiles = false;
    this.showCompareControls();
    this.refreshNow();
  }

  private stopComparing(): void {
    this.other = null;
    this.swappedFiles = false;
    this.onlyDiffs = false;
    this.clearComparison();
    this.refreshNow();
  }

  /** Compare the input with the second file, after the parse that is shown. */
  private runCompare(request: Request, mine: number, response: ParseResponse): void {
    if (!this.other || !this.bytes || this.serverInput) {
      this.clearComparison();
      return;
    }
    if (!response.ok || !response.trace) {
      this.clearComparison();
      return;
    }
    this.loadCompareKeys(response.id);
    this.client.compare({ ...request, compare_keys: this.compareKeys }, this.other.bytes).then(
      (answer) => {
        if (mine === this.generation) this.applyComparison(answer);
      },
      (error: unknown) => {
        if (mine !== this.generation) return;
        this.clearComparison();
        this.ended(error);
      },
    );
  }

  /** What the nodes of `to` should say, from the marks of `from` (the two trees have the same shape). */
  private overlay(to: TraceNode, from: TraceNode): void {
    to.diff = from.diff ?? null;
    to.diff_below = from.diff_below ?? null;
    to.children.forEach((child, index) => {
      const source = from.children[index];
      if (source) this.overlay(child, source);
    });
  }

  private applyComparison(answer: CompareResponse): void {
    if (!answer.ok || !answer.a || !answer.b || !answer.summary || !this.trace) {
      this.clearComparison();
      const why = answer.error ?? answer.diagnostics[0];
      if (why) this.raise([why]);
      return;
    }
    this.comparison = answer;
    this.overlay(this.trace, answer.a.trace);
    this.tree.setGhosts(this.sideBySide ? [] : answer.ghosts);
    this.hex.setChanged(answer.a.bytes);
    this.showCompareControls();
    this.showSideBySide();
    element('status').textContent += ` · compared with ${this.other?.name ?? 'the other file'}: ${this.compareText()}`;
    // a key that could not match a list is said, and the list was matched by index
    const note = answer.notes[0];
    if (note) {
      const more = answer.notes.length - 1;
      const text = more > 0 ? `${note} (and ${more} more)` : note;
      element('status').textContent += ` · ${text}`;
      element('layout-live').textContent = text;
    }
    this.showSelection(this.selection && this.trace ? nodeAt(this.trace, this.selection) : null);
  }

  private clearComparison(): void {
    this.comparison = null;
    this.tree.setGhosts([]);
    this.tree.setOnlyDiffs(false);
    this.hex.setChanged([]);
    this.showCompareControls();
    this.showSideBySide();
  }

  /** What the summary says: how many fields differ, and how. */
  private compareText(): string {
    const summary = this.comparison?.summary;
    if (!summary) return '';
    if (summary.identical) return 'identical';
    const parts = [`${summary.changed} of ${Math.max(summary.fields_a, summary.fields_b)} fields differ`];
    if (summary.only_a > 0) parts.push(`${summary.only_a} only in ${this.thisLetter()}`);
    if (summary.only_b > 0) parts.push(`${summary.only_b} only in ${this.otherLetter()}`);
    const matched = (this.comparison?.lists ?? []).flatMap((list) => {
      const by = this.comparison?.a ? nodeAt(this.comparison.a.trace, list.path)?.matched_by : null;
      return by ? [`${list.name} by ${by}`] : [];
    });
    if (matched.length > 0) parts.push(`matched by key: ${matched.join(', ')}`);
    return parts.join(' · ');
  }

  // ── matching the elements of a list by a key ───────────────────────────────

  /** The field chosen for each list (its name from the root); empty: by index. Kept in the browser, for the schema. */
  private compareKeys: Record<string, string> = {};
  private compareKeysFor: string | null = null;
  /** The list that the dialog is asking about. */
  private matchList: CompareList | null = null;

  private compareKeysName(id: string | null): string {
    return `doe.compare-keys.${id ?? ''}`;
  }

  /** The choices kept for the schema, when it is another one than the last time. */
  private loadCompareKeys(id: string | null): void {
    if (this.compareKeysFor === id) return;
    this.compareKeysFor = id;
    this.compareKeys = {};
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(this.compareKeysName(id)) ?? '{}');
      if (saved && typeof saved === 'object') {
        for (const [list, field] of Object.entries(saved)) if (typeof field === 'string') this.compareKeys[list] = field;
      }
    } catch {
      // nothing was kept
    }
  }

  private saveCompareKeys(): void {
    try {
      localStorage.setItem(this.compareKeysName(this.compareKeysFor), JSON.stringify(this.compareKeys));
    } catch {
      // the choice is for this visit
    }
  }

  /** `#`: ask which field matches the elements of the selected list. */
  private openMatch(): void {
    const answer = this.comparison;
    if (!answer) {
      this.say('Not comparing: open a second file with Compare with…');
      return;
    }
    const selection = this.selection;
    const list = selection
      ? answer.lists
          .filter((l) => l.path.length <= selection.length && l.path.every((index, at) => selection[at] === index))
          .sort((x, y) => y.path.length - x.path.length)[0]
      : undefined;
    if (!list) {
      this.say('Select a list of records (or something inside one) first: its elements are matched by a field of theirs');
      return;
    }
    this.matchList = list;
    const current = this.compareKeys[list.name] ?? list.schema_key ?? list.candidates[0] ?? '';
    element('match-title').textContent = `Match the elements of ${list.name}`;
    element('match-where').textContent =
      list.candidates.length > 0
        ? `${list.len} elements. Fields that are different in every one: ${list.candidates.join(', ')}.`
        : `${list.len} elements. No field is different in every element (or the list is too long to look through): type the name of one, or leave it empty for the index.`;
    element<HTMLInputElement>('match-field').value = current;
    element('match-fields').replaceChildren(
      ...list.candidates.map((name) => {
        const option = document.createElement('option');
        option.value = name;
        return option;
      }),
    );
    element<HTMLDialogElement>('match-dialog').showModal();
    element<HTMLInputElement>('match-field').select();
  }

  private matchSetup(): void {
    const dialog = element<HTMLDialogElement>('match-dialog');
    const choose = (field: string): void => {
      const list = this.matchList;
      if (!list) return;
      this.compareKeys[list.name] = field;
      this.saveCompareKeys();
      dialog.close();
      this.refreshNow();
    };
    element('match-close').addEventListener('click', () => dialog.close());
    element('match-cancel').addEventListener('click', () => dialog.close());
    element('match-index').addEventListener('click', () => choose(''));
    element<HTMLFormElement>('match-form').addEventListener('submit', (event) => {
      event.preventDefault();
      choose(element<HTMLInputElement>('match-field').value.trim());
    });
  }

  private showCompareControls(): void {
    element('compare-stop').hidden = this.other === null;
    const summary = element('compare-summary');
    summary.hidden = this.comparison === null;
    summary.textContent = this.comparison ? `${this.thisLetter()}: ${this.compareText()}` : '';
    summary.classList.toggle('identical', this.comparison?.summary?.identical ?? false);
    element('compare-view').hidden = this.comparison === null;
    element('compare-match').hidden = this.comparison === null;
    element<HTMLButtonElement>('compare-view').setAttribute('aria-pressed', String(this.sideBySide));
  }

  /** The two trees side by side, or the one tree with marks. */
  private showSideBySide(): void {
    const on = this.comparison !== null && this.sideBySide;
    element('tree-box').classList.toggle('side-by-side', on);
    const other = element('tree-other');
    other.hidden = !on;
    element('tree').dataset.title = on ? `${this.thisLetter()} · ${this.inputName ?? ''}` : '';
    other.dataset.title = on ? `${this.otherLetter()} · ${this.other?.name ?? ''}` : '';
    if (!on || !this.comparison?.b) return;
    this.treeOther ??= new TreeView(
      other,
      (path) => this.selectFromOther(path),
      (key) => this.radixes.of(key),
    );
    this.treeOther.setTrace(this.comparison.b.trace);
    this.treeOther.setOnlyDiffs(this.onlyDiffs);
    this.syncOther();
  }

  /** The node of the other file that is the same field as the one at `path` here. */
  private otherNode(path: Path | null): TraceNode | null {
    const there = this.otherPath(path);
    return there && this.comparison?.b ? nodeAt(this.comparison.b.trace, there) : null;
  }

  private otherPath(path: Path | null): Path | null {
    if (!path || !this.trace || !this.comparison?.b || !nodeAt(this.trace, path)) return null;
    return resolvePath(this.comparison.b.trace, pathText(this.trace, path));
  }

  /** Side by side, the tree of the other file follows the selection. */
  private syncOther(): void {
    if (!this.treeOther || !this.sideBySide) return;
    const there = this.otherPath(this.selection);
    if (there) this.treeOther.select(there, true);
  }

  /** A field of the other tree was clicked: the same field here. */
  private selectFromOther(path: Path): void {
    if (!this.comparison?.b || !this.trace) return;
    if (!nodeAt(this.comparison.b.trace, path)) return;
    const here = resolvePath(this.trace, pathText(this.comparison.b.trace, path));
    if (here) this.select(here, 'tree');
  }

  /** The places that differ, in the order of the tree: the fields that changed or that only this file has, and the
   *  place after the children of a parent where the other file has something more. */
  private differences(): number[][] {
    const found: number[][] = [];
    const walk = (node: TraceNode, path: number[]): void => {
      if (node.diff === 'changed' || node.diff === 'only') found.push(path);
      node.children.forEach((child, index) => walk(child, [...path, index]));
    };
    if (this.trace) walk(this.trace, []);
    if (!this.sideBySide) {
      const parents = new Set<string>();
      for (const ghost of this.comparison?.ghosts ?? []) {
        if (parents.has(ghost.parent.join('.'))) continue;
        parents.add(ghost.parent.join('.'));
        found.push([...ghost.parent, GHOST_BASE]);
      }
    }
    return found.sort((a, b) => {
      for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return (a[i] ?? 0) - (b[i] ?? 0);
      return a.length - b.length;
    });
  }

  /** `>` and `<`: the next or the previous difference, in the Parsed pane or in the Bytes pane. */
  private goToDifference(forward: boolean): void {
    if (!this.comparison || !this.trace) return;
    if (this.lastPane === 'bytes') {
      const ranges = this.comparison.a?.bytes ?? [];
      if (ranges.length === 0) {
        this.say('no bytes differ');
        return;
      }
      const node = this.selection ? nodeAt(this.trace, this.selection) : null;
      const at = (node && byteRange(node)?.first) ?? -1;
      const found = forward ? ranges.find((range) => range[0] > at) : [...ranges].reverse().find((range) => range[0] < at);
      const range = found ?? (forward ? ranges[0] : ranges[ranges.length - 1]);
      if (!range) return;
      const field = findByte(this.trace, range[0]);
      if (field) this.select(field, 'hex');
      this.hex.reveal(range[0]);
      this.say(found ? `bytes ${range[0].toString(16)}…${(range[1] - 1).toString(16)} differ` : `back at the ${forward ? 'first' : 'last'} difference`);
      return;
    }
    const places = this.differences();
    if (places.length === 0) {
      this.say('nothing differs');
      return;
    }
    const here = this.selection ?? [];
    const before = (a: number[], b: readonly number[]): boolean => {
      for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return (a[i] ?? 0) < (b[i] ?? 0);
      return a.length < b.length;
    };
    const found = forward ? places.find((place) => before([...here], place)) : [...places].reverse().find((place) => before(place, here));
    const target = found ?? (forward ? places[0] : places[places.length - 1]);
    if (!target) return;
    this.select(target, 'tree');
    this.say(found ? 'next difference' : `back at the ${forward ? 'first' : 'last'} difference`);
  }

  /** `=`: leave out the fields that are the same, or show them again. */
  private toggleOnlyDifferences(): void {
    this.onlyDiffs = !this.onlyDiffs;
    this.tree.setOnlyDiffs(this.onlyDiffs);
    this.treeOther?.setOnlyDiffs(this.onlyDiffs);
    this.say(this.onlyDiffs ? 'only the differences (= shows everything again)' : 'everything is shown');
  }

  /** `V`: the other file is the one that is shown, and this one the other. */
  private swapFiles(): void {
    if (!this.other || !this.bytes) return;
    const mine = { bytes: this.bytes, name: this.inputName ?? '' };
    const there = this.other;
    this.setInput(there.bytes, there.name);
    this.other = mine;
    this.swappedFiles = !this.swappedFiles;
    this.refreshNow();
    this.say(`the bytes and the tree are of file ${this.thisLetter()}`);
  }

  /** `|`: the two trees side by side, or the tree of the first file with marks. */
  private toggleCompareView(): void {
    this.sideBySide = !this.sideBySide;
    try {
      localStorage.setItem('doe.compare-view', this.sideBySide ? 'side-by-side' : 'annotated');
    } catch {
      // the choice is not kept: it is for this visit
    }
    this.tree.setGhosts(this.sideBySide || !this.comparison ? [] : this.comparison.ghosts);
    this.showCompareControls();
    this.showSideBySide();
    this.say(this.sideBySide ? 'the two files side by side (| goes back to the marks)' : 'the first file with marks (| puts the two side by side)');
  }
}
