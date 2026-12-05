// The Log tab of the Status pane: what happened, newest first. An entry is an error or a warning that an action caused
// (whether or not it popped up), the result of a detection, or the result of another action (a file opened or saved...).
// Problems found while a schema is typed are not logged: the Problems list has them. The log is in memory, it holds a few
// hundred entries, and it is cleared when a file is opened.

import type { Diagnostic } from './doe.js';

/** How many entries are kept: the oldest go first. */
export const LOG_LIMIT = 200;

export type LogSeverity = 'error' | 'warning' | 'info';

export interface LogEntry {
  time: Date;
  severity: LogSeverity;
  message: string;
  position: Diagnostic['position'];
  /** What caused it: `Open`, `Detect`, `Save`... */
  action: string;
  /** How many identical entries came one after the other. */
  count: number;
}

/** The time of an entry as it is shown: hours, minutes and seconds. */
export function clock(time: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(time.getHours())}:${two(time.getMinutes())}:${two(time.getSeconds())}`;
}

/** The entries of the log, the newest first. */
export class ActivityLog {
  private entries: LogEntry[] = [];

  get all(): readonly LogEntry[] {
    return this.entries;
  }

  /** Add an entry; one like the newest (same severity, message, action and place) is counted, not added again. */
  add(severity: LogSeverity, message: string, action: string, position: Diagnostic['position'] = null, time = new Date()): void {
    const newest = this.entries[0];
    const samePlace = (newest?.position?.line ?? 0) === (position?.line ?? 0) && (newest?.position?.column ?? 0) === (position?.column ?? 0);
    if (newest && newest.severity === severity && newest.message === message && newest.action === action && samePlace) {
      newest.count += 1;
      newest.time = time;
      return;
    }
    this.entries.unshift({ time, severity, message, position, action, count: 1 });
    if (this.entries.length > LOG_LIMIT) this.entries.length = LOG_LIMIT;
  }

  clear(): void {
    this.entries = [];
  }
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** The two tabs of the Status pane and the list of the Log tab. */
export class LogView {
  private readonly log = new ActivityLog();
  private readonly statusTab: HTMLButtonElement;
  private readonly logTab: HTMLButtonElement;
  private readonly statusPanel: HTMLElement;
  private readonly logPanel: HTMLElement;
  private readonly list: HTMLElement;
  /** How many entries came since the Log tab was last shown. */
  private unseen = 0;

  constructor(
    root: HTMLElement,
    private readonly onPick: (position: NonNullable<Diagnostic['position']>) => void,
  ) {
    const find = <T extends HTMLElement>(selector: string): T => {
      const found = root.querySelector<T>(selector);
      if (!found) throw new Error(`the Status pane has no ${selector}`);
      return found;
    };
    this.statusTab = find('#tab-status');
    this.logTab = find('#tab-log');
    this.statusPanel = find('#status-panel');
    this.logPanel = find('#log-panel');
    this.list = find('#log');
    this.statusTab.addEventListener('click', () => this.select('status'));
    this.logTab.addEventListener('click', () => this.select('log'));
    // the arrow keys move between the two tabs
    for (const tab of [this.statusTab, this.logTab]) {
      tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const to = tab === this.statusTab ? 'log' : 'status';
        this.select(to);
        (to === 'log' ? this.logTab : this.statusTab).focus();
      });
    }
    find('#log-clear').addEventListener('click', () => this.clear());
    this.list.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-entry]');
      const entry = target?.dataset.entry !== undefined ? this.log.all[Number(target.dataset.entry)] : undefined;
      if (entry?.position) this.onPick(entry.position);
    });
    this.draw();
  }

  /** Whether the Log tab is the one that is shown. */
  get showing(): boolean {
    return !this.logPanel.hidden;
  }

  get entries(): readonly LogEntry[] {
    return this.log.all;
  }

  select(tab: 'status' | 'log'): void {
    const logShown = tab === 'log';
    this.statusPanel.hidden = logShown;
    this.logPanel.hidden = !logShown;
    this.statusTab.setAttribute('aria-selected', String(!logShown));
    this.logTab.setAttribute('aria-selected', String(logShown));
    this.statusTab.tabIndex = logShown ? -1 : 0;
    this.logTab.tabIndex = logShown ? 0 : -1;
    if (logShown) this.unseen = 0;
    this.draw();
  }

  add(severity: LogSeverity, message: string, action: string, position: Diagnostic['position'] = null): void {
    this.log.add(severity, message, action, position);
    if (!this.showing) this.unseen += 1;
    this.draw();
  }

  /** Log the problems of an action. */
  addProblems(items: readonly Diagnostic[], action: string): void {
    for (const item of items) this.add(item.severity, item.message, action, item.position);
  }

  clear(): void {
    this.log.clear();
    this.unseen = 0;
    this.draw();
  }

  private draw(): void {
    this.logTab.textContent = this.unseen > 0 && !this.showing ? `Log (${this.unseen})` : 'Log';
    this.logTab.setAttribute('aria-label', this.unseen > 0 && !this.showing ? `Log, ${this.unseen} new` : 'Log');
    this.list.replaceChildren(
      ...this.log.all.map((entry, index) => {
        const row = make(entry.position ? 'button' : 'div', undefined, `log-entry ${entry.severity}`);
        row.setAttribute('role', 'listitem');
        if (row instanceof HTMLButtonElement) row.type = 'button';
        row.dataset.entry = String(index);
        row.append(make('span', clock(entry.time), 'log-time'));
        row.append(make('span', entry.severity === 'warning' ? 'Warning' : entry.severity === 'error' ? 'Error' : 'Info', 'log-kind'));
        row.append(make('span', entry.action, 'log-action'));
        if (entry.position) row.append(make('span', `${entry.position.line}:${entry.position.column}`, 'log-where'));
        row.append(make('span', entry.message, 'log-message'));
        if (entry.count > 1) row.append(make('span', `×${entry.count}`, 'log-count'));
        return row;
      }),
    );
  }
}
