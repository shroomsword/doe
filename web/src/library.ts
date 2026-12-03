// The library of types that are kept in the browser: schema files saved from the editor, listed in the type browser as the
// Browser source. They are stored in IndexedDB, which has room for many files and keeps them across visits; a copy is kept
// in memory, which is what the page reads, so the library still works for the visit when the browser will not store it (a
// private window, blocked or full storage), and `persistent` says whether it will be there next time.

import { type Node, type Outline, importsOf, readOutline } from './schema-text.js';

const DATABASE = 'doe-library';
const STORE = 'files';

/** The folder of the types of the library in the paths that the page shows (`browser/team/png.yaml`). */
export const LIBRARY_FOLDER = 'browser/';

/** The file name that a type of the library gets when it is saved under `name`. */
export function fileNameOf(name: string): string {
  return /\.(ya?ml|ksy)$/i.test(name) ? name : `${name}.yaml`;
}

/** Whether `name` can be the name of a file of the library: folders and a file name, no `..`, no empty part. */
export function validName(name: string): boolean {
  if (name.trim() === '' || name.startsWith('/') || name.includes('\\')) return false;
  return name.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part));
}

function child(node: Node, key: string): Node | undefined {
  return node.children.find((c) => c.kind === 'key' && c.key === key);
}

/** The id that a schema text declares (the top-level `id:` or `meta.id:`), or null. */
export function schemaId(text: string, outline: Outline = readOutline(text)): string | null {
  const top = outline.roots.find((n) => n.kind === 'key' && n.key === 'id');
  if (top?.value) return top.value.replace(/^["']|["']$/g, '');
  const meta = outline.roots.find((n) => n.kind === 'key' && n.key === 'meta');
  const id = meta ? child(meta, 'id') : undefined;
  return id?.value ? id.value.replace(/^["']|["']$/g, '') : null;
}

/** The names that a schema text imports, as written. */
export function importNames(text: string): string[] {
  return importsOf(readOutline(text)).flatMap((node) => (node.value ? [node.value.replace(/^["']|["']$/g, '')] : []));
}

/** One file of the library. */
export interface LibraryFile {
  /** The path in the library, with its folders: `team/png.yaml`. */
  path: string;
  text: string;
}

function request<T>(call: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    call.onsuccess = () => resolve(call.result);
    call.onerror = () => reject(call.error ?? new Error('IndexedDB failed'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => {
      if (!opening.result.objectStoreNames.contains(STORE)) opening.result.createObjectStore(STORE, { keyPath: 'path' });
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error ?? new Error('IndexedDB did not open'));
    opening.onblocked = () => reject(new Error('IndexedDB is blocked'));
  });
}

export class BrowserLibrary {
  private readonly files = new Map<string, string>();
  private database: IDBDatabase | null = null;
  /** Whether the files are stored in the browser; false when only this visit has them. */
  persistent = false;
  /** Why they are not stored, when they are not. */
  reason: string | null = null;

  /** Open the library and read what it holds. It never fails: without storage it is empty and in memory. */
  static async open(): Promise<BrowserLibrary> {
    const library = new BrowserLibrary();
    try {
      if (typeof indexedDB === 'undefined') throw new Error('this browser has no IndexedDB');
      const database = await openDatabase();
      const rows = await request<LibraryFile[]>(database.transaction(STORE, 'readonly').objectStore(STORE).getAll());
      for (const row of rows) library.files.set(row.path, row.text);
      library.database = database;
      library.persistent = true;
    } catch (error) {
      library.reason = error instanceof Error ? error.message : String(error);
    }
    return library;
  }

  /** The files, in the order of their paths. */
  list(): LibraryFile[] {
    return [...this.files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, text]) => ({ path, text }));
  }

  get size(): number {
    return this.files.size;
  }

  has(path: string): boolean {
    return this.files.has(path);
  }

  get(path: string): string | undefined {
    return this.files.get(path);
  }

  /** Write a file. The memory is changed first; when the store refuses, the library says that it is not kept. */
  async put(path: string, text: string): Promise<void> {
    this.files.set(path, text);
    await this.store((store) => store.put({ path, text }));
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
    await this.store((store) => store.delete(path));
  }

  /** Give a file another path. */
  async rename(from: string, to: string): Promise<void> {
    const text = this.files.get(from);
    if (text === undefined) return;
    this.files.delete(from);
    this.files.set(to, text);
    await this.store((store) => {
      store.delete(from);
      return store.put({ path: to, text });
    });
  }

  private async store(work: (store: IDBObjectStore) => IDBRequest): Promise<void> {
    if (!this.database) return;
    try {
      const transaction = this.database.transaction(STORE, 'readwrite');
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB failed'));
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB stopped'));
      });
      work(transaction.objectStore(STORE));
      await done;
    } catch (error) {
      this.persistent = false;
      this.reason = error instanceof Error ? error.message : String(error);
    }
  }

  /**
   * The files that a file imports, and what those import, found in the library by the name as it is written: `name`,
   * `name.yaml`, `name.ksy`, in the folder of the importing file or at the top (a leading slash is the top), and by the id
   * that a file declares. A name that is not in the library is left out.
   */
  importsOf(path: string): string[] {
    const found = new Set<string>();
    const visit = (from: string): void => {
      const text = this.files.get(from);
      if (text === undefined) return;
      for (const name of importNames(text)) {
        const target = this.resolve(name, from);
        if (target !== null && target !== path && !found.has(target)) {
          found.add(target);
          visit(target);
        }
      }
    };
    visit(path);
    return [...found];
  }

  /** The path of the file that the import `name` of the file `from` means, or null. */
  resolve(name: string, from: string): string | null {
    const top = name.startsWith('/');
    const bare = top ? name.slice(1) : name;
    const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    const bases = top ? [bare] : [`${folder}${bare}`, bare];
    for (const base of bases) {
      for (const candidate of /\.(ya?ml|ksy)$/i.test(base) ? [base] : [`${base}.yaml`, `${base}.yml`, `${base}.ksy`]) {
        if (this.files.has(candidate)) return candidate;
      }
    }
    // the id that a file declares
    if (!bare.includes('/')) for (const [path, text] of this.files) if (schemaId(text) === bare) return path;
    return null;
  }
}
