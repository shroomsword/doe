// Finding the schema of the opened file among the gallery formats: the library
// ranks them (by signature, then by name), and the first that parses the file
// wins. A definition is fetched only when it is its turn, so the page does not
// download the gallery to find one format.

import { CallEnded } from './client.js';
import type { DetectSource, DetectWhy, OrderResponse, ParseResponse, Request } from './doe.js';

/** A format of the gallery as `gallery.json` lists it, with its signature when it has one. */
export interface GalleryFormat {
  path: string;
  id: string;
  title: string | null;
  imports: string[];
  magic?: { offset: number; bytes: number[] }[];
  /** Other starts of a file of the format, when it has more than one (see `DetectSource`). */
  alternatives?: { offset: number; bytes: number[] }[][];
  checks?: number;
  /** The definition says what a file of it holds (`filesystem:` or `payload:`): between equal fits it is tried first. */
  informative?: boolean;
  names?: string[];
  /** A type of doe's own library (`types/`), served with the page, not a format of the Kaitai Struct gallery. */
  bundled?: boolean;
  /** Parsed in the tests with a file of the format: written by its own tool, or built by hand. */
  verified?: 'real' | 'crafted';
  /** A prefix that the paths of the format and of its imports have here and not in the schema's own files (`browser/` for the library kept in the browser). */
  base?: string;
}

/** The folder of the types of doe's own library in the manifest and beside the page (`library/tar.yaml`). */
export const BUNDLED_FOLDER = 'library/';

/** Whether a path of the manifest is a type of doe's own library, which is served with the page. */
export function isBundled(path: string): boolean {
  return path.startsWith(BUNDLED_FOLDER);
}

/** The folder of the types of the library kept in the browser in the paths that detection uses (`browser/team/png.yaml`). */
export const BROWSER_BASE = 'browser/';

/** Whether a path is of a type of the library kept in the browser. */
export function isBrowserPath(path: string): boolean {
  return path.startsWith(BROWSER_BASE);
}

/** Where a path of the manifest comes from, as the schema list says it. */
export function galleryOrigin(path: string): 'bundled' | 'gallery' | 'browser' {
  return isBrowserPath(path) ? 'browser' : isBundled(path) ? 'bundled' : 'gallery';
}

export interface Attempt {
  name: string;
  why: DetectWhy;
  /** `fit` is the one that parses the file. */
  result: 'fit' | 'failed' | 'stopped' | 'not fetched';
  detail: string;
}

export interface Found {
  /** The format that parses the file, with its definition and what it imports. */
  chosen: { format: GalleryFormat; text: string; files: Record<string, string> } | null;
  attempts: Attempt[];
  /** How many formats there were, and how many were left out because the file does not start with their signature. */
  known: number;
  excluded: number;
}

export interface Deps {
  formats: GalleryFormat[];
  order(sources: DetectSource[], name: string | null, all: boolean): Promise<OrderResponse>;
  /** The text of a file of the gallery, by path. */
  fetchText(path: string): Promise<string>;
  /** Parse the input with a schema; throws `CallEnded` when the parse is stopped. */
  parse(request: Request): Promise<ParseResponse>;
  progress(text: string): void;
  cancelled(): boolean;
}

export const WHY: Record<DetectWhy, string> = {
  signatureandname: 'the signature and the name fit',
  signature: 'the file starts with its signature',
  name: 'the name of the file fits',
  remaining: 'no signature to check; tried because all were asked for',
};

/** The words for a short line of the report. */
export function describe(attempt: Attempt): string {
  return `${attempt.name} (${WHY[attempt.why]}): ${attempt.result === 'fit' ? 'parsed' : attempt.detail}`;
}

/** Try the formats in the library's order; the first that parses the input is the answer. */
export async function detectGallery(deps: Deps, name: string | null, all: boolean): Promise<Found> {
  const sources: DetectSource[] = deps.formats.map((format) => ({
    name: format.id,
    magic: format.magic ?? [],
    alternatives: format.alternatives ?? [],
    checks: format.checks ?? 0,
    informative: format.informative ?? false,
    names: format.names ?? [format.id.toLowerCase()],
  }));
  const ranked = await deps.order(sources, name, all);
  const found: Found = { chosen: null, attempts: [], known: deps.formats.length, excluded: ranked.excluded };
  if (!ranked.ok) return found;
  for (const [position, { index, why }] of ranked.order.entries()) {
    if (deps.cancelled()) break;
    const format = deps.formats[index];
    if (!format) continue;
    deps.progress(`trying ${format.id} (${position + 1} of ${ranked.order.length})…`);
    const attempt: Attempt = { name: format.id, why, result: 'failed', detail: '' };
    found.attempts.push(attempt);
    let text: string;
    let files: Record<string, string> = {};
    try {
      const fetched = await Promise.all([format.path, ...format.imports].map((path) => deps.fetchText(path)));
      text = fetched[0] ?? '';
      files = Object.fromEntries(format.imports.map((path, i) => [path, fetched[i + 1] ?? '']));
    } catch (error) {
      attempt.result = 'not fetched';
      attempt.detail = `could not fetch the definition: ${String(error)}`;
      continue;
    }
    try {
      const base = format.base ?? '';
      const strip = (path: string): string => (base !== '' && path.startsWith(base) ? path.slice(base.length) : path);
      const answer = await deps.parse({ schema: text, files: Object.fromEntries(Object.entries(files).map(([path, content]) => [strip(path), content])), path: strip(format.path), include_paths: [''] });
      if (answer.ok && answer.error === null && answer.diagnostics.length === 0) {
        attempt.result = 'fit';
        found.chosen = { format, text, files };
        break;
      }
      const problem = answer.error ?? answer.diagnostics[0];
      attempt.detail = `did not fit: ${problem?.message ?? 'the parse failed'}`;
    } catch (error) {
      if (error instanceof CallEnded && error.reason === 'cancelled') {
        found.attempts.pop();
        break;
      }
      attempt.result = 'stopped';
      attempt.detail = error instanceof CallEnded ? `stopped: ${error.message}` : `stopped: ${String(error)}`;
    }
  }
  return found;
}
