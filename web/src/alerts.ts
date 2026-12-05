// The pop-up for an error or a warning: a modal dialog that has to be dismissed. It opens when an *action* of the person
// goes wrong (a file is opened, a schema is loaded, a type is chosen...), not while a schema is being typed, whose problems
// are underlined in the editor and listed in the Status pane. What it shows is also in the Log tab of the Status pane (even
// when the pop-up is off): the pop-up never opens that pane, and dismissing it does not either (a button of its own can).

import type { Diagnostic } from './doe.js';

const ENABLED_KEY = 'doe.alerts';

/** What the pop-up needs from the page. */
export interface AlertHost {
  /** Whether the Status pane is shown now. */
  statusShown(): boolean;
  /** Show the Status pane (the button of the pop-up). */
  showStatus(): void;
  /** The problems that are new: the page logs them, whether the pop-up is on or not. */
  logged(items: Diagnostic[]): void;
  /** The setting was changed in the pop-up. */
  settingChanged(): void;
}

/** The text that says which problem it is: the same for the same problem, so that it is not shown twice. */
export function alertKey(item: Diagnostic): string {
  const at = item.position ? `${item.position.line}:${item.position.column}` : '';
  return `${item.severity}|${item.kind}|${at}|${item.message}`;
}

/** What the pop-up shows of a list of problems: the suggestions to try (`fix`) are only for the list in the Status pane. */
export function alertable(items: readonly Diagnostic[]): Diagnostic[] {
  return items.filter((item) => item.kind !== 'fix');
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export class Alerts {
  /** The problems that were popped up and have not gone since, so that the same one does not ask twice. */
  private readonly seen = new Set<string>();
  /** The problems that were logged and have not gone since (the log has its own, since it is cleared when a file is opened). */
  private readonly logSeen = new Set<string>();
  /** The problems that the dialog that is open lists. */
  private shown: Diagnostic[] = [];
  private readonly list: HTMLElement;
  private readonly title: HTMLElement;
  private readonly note: HTMLElement;
  private readonly showButton: HTMLButtonElement;
  private readonly setting: HTMLInputElement;

  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly host: AlertHost,
  ) {
    const find = <T extends HTMLElement>(selector: string): T => {
      const found = dialog.querySelector<T>(selector);
      if (!found) throw new Error(`the alert dialog has no ${selector}`);
      return found;
    };
    this.list = find('#alert-list');
    this.title = find('#alert-title');
    this.note = find('#alert-note');
    this.showButton = find('#alert-show');
    this.setting = find('#alert-on');
    this.setting.addEventListener('change', () => {
      this.enabled = this.setting.checked;
      this.host.settingChanged();
    });
    find('#alert-ok').addEventListener('click', () => this.dialog.close());
    find('#alert-close').addEventListener('click', () => this.dialog.close());
    this.showButton.addEventListener('click', () => {
      this.dialog.close();
      this.host.showStatus();
    });
    this.dialog.addEventListener('close', () => {
      this.shown = [];
    });
  }

  /** Whether the pop-up is on (it is at first; the choice is kept in the browser). */
  get enabled(): boolean {
    try {
      return localStorage.getItem(ENABLED_KEY) !== '0';
    } catch {
      return true;
    }
  }

  set enabled(on: boolean) {
    try {
      localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
    } catch {
      // no storage: the choice is not kept
    }
    this.setting.checked = on;
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  /**
   * Forget the problems that are not in `items` (they have gone, so a return of one is news): used with the problems of a
   * run, and not with a single error that is not part of a list.
   */
  settle(items: readonly Diagnostic[]): void {
    const now = new Set(items.map(alertKey));
    for (const key of this.seen) if (!now.has(key)) this.seen.delete(key);
    for (const key of this.logSeen) if (!now.has(key)) this.logSeen.delete(key);
  }

  /** The log was cleared: the problems that are still there are logged again by the next action. */
  forgetLogged(): void {
    this.logSeen.clear();
  }

  /** Pop up the problems of `items` that were not popped up before; one that is shown is not shown again. */
  report(items: readonly Diagnostic[]): void {
    // the log has them whether the pop-up is on or not
    const news = alertable(items).filter((item) => !this.logSeen.has(alertKey(item)));
    for (const item of news) this.logSeen.add(alertKey(item));
    if (news.length > 0) this.host.logged(news);
    const fresh = alertable(items).filter((item) => !this.seen.has(alertKey(item)));
    if (fresh.length === 0) return;
    for (const item of fresh) this.seen.add(alertKey(item));
    // the setting off: the problems are in the Status pane and the editor only
    if (!this.enabled) return;
    this.shown.push(...fresh);
    this.draw();
    if (!this.dialog.open) this.dialog.showModal();
  }

  private draw(): void {
    const errors = this.shown.filter((item) => item.severity === 'error').length;
    const warnings = this.shown.length - errors;
    this.title.textContent = errors > 0 && warnings > 0 ? 'Errors and warnings' : warnings > 0 ? (warnings === 1 ? 'Warning' : 'Warnings') : errors === 1 ? 'Error' : 'Errors';
    this.list.replaceChildren(
      ...this.shown.map((item) => {
        const row = make('li', undefined, `alert-item ${item.severity}`);
        row.append(make('span', item.severity === 'warning' ? 'Warning' : 'Error', 'alert-severity'));
        if (item.position) row.append(make('span', `${item.position.line}:${item.position.column}`, 'alert-where'));
        row.append(make('span', item.message, 'alert-message'));
        return row;
      }),
    );
    const hidden = !this.host.statusShown();
    this.showButton.hidden = !hidden;
    this.note.textContent = hidden ? 'The Status pane is hidden: it lists these when it is shown.' : '';
    this.setting.checked = this.enabled;
  }
}
