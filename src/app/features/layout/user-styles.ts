import { DestroyRef, inject, Service, signal } from '@angular/core';
import { ELECTRON_API } from '../../electron-api';

const storageKey = 'notebooks.user-css.v1';
export const cssExample =
  '.preview h1 { color: var(--accent); }\n.source .cm-content { line-height: 1.8; }';
const invalid = 'Use plain CSS rules with no imports, nesting, escapes or external resources.';

export async function fetchGitHubCSS(value: string, signal: AbortSignal): Promise<string> {
  try {
    return await downloadCSS(value, signal);
  } catch (error) {
    if (!signal.aborted) {
      try {
        console.warn({ code: 'theme-rejected', time: new Date().toISOString() });
      } catch {
        // Preserve the original failure if local diagnostics are unavailable.
      }
    }
    throw error;
  }
}

async function downloadCSS(value: string, signal: AbortSignal): Promise<string> {
  const url = URL.parse(value);
  if (
    url?.protocol !== 'https:' ||
    url.host !== 'raw.githubusercontent.com' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.split('/').filter(Boolean).length < 4
  ) {
    throw new Error(
      'Enter a public GitHub Raw URL starting with https://raw.githubusercontent.com/.',
    );
  }

  const response = await fetch(url.href, {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok || !response.body) throw new Error('Could not load the GitHub file.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let css = '';
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) return css + decoder.decode();
    bytes += chunk.byteLength;
    if (bytes > 100000) {
      await reader.cancel();
      throw new Error('Choose a stylesheet up to 100 KB.');
    }
    css += decoder.decode(chunk, { stream: true });
  }
}

// Only user-selected styles are accepted. Note content never enters this parser.
export function compileStyles(text: string): CSSStyleSheet {
  if (text.length > 100000) throw new Error('Choose a stylesheet under 100,000 characters.');
  const source = text.replace(/\\?\/\*[\s\S]*?\*\//g, '');
  if (/[@\\]/.test(source) || /(?:url|image|image-set|src|paint|cross-fade)\s*\(/i.test(source))
    throw new Error(invalid);
  const input = new CSSStyleSheet();
  input.replaceSync(source);
  if (!input.cssRules.length) throw new Error('Enter at least one CSS rule.');
  const output = new CSSStyleSheet();
  output.replaceSync('@scope (app-root) to (app-dialog, dialog, .toast) {}');
  const scope = output.cssRules[0] as CSSGroupingRule;
  // Native nesting applies the same specificity boost to every selector in a list.
  // Keep the scope boundary around dialogs and recovery controls.
  scope.insertRule(':scope#workspace {}');
  const workspace = scope.cssRules[0] as CSSStyleRule;
  for (const rule of input.cssRules) {
    if (!(rule instanceof CSSStyleRule) || rule.cssRules.length || !rule.style.length)
      throw new Error(invalid);
    workspace.insertRule(rule.cssText, workspace.cssRules.length);
  }
  return output;
}

@Service()
export class UserStyles {
  readonly text = signal('');
  readonly enabled = signal(false);
  private sheet?: CSSStyleSheet;

  constructor() {
    const stop = inject(ELECTRON_API)?.onDisableUserStyles?.(() => {
      this.disable();
    });
    inject(DestroyRef).onDestroy(() => {
      stop?.();
      this.install();
    });
    try {
      const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
      if (data && typeof data === 'object' && 'text' in data && typeof data.text === 'string') {
        this.text.set(data.text);
        if ('enabled' in data && data.enabled === true) this.install(compileStyles(data.text));
      }
    } catch {
      this.install();
    }
  }
  private install(sheet?: CSSStyleSheet): void {
    if (!this.sheet && !sheet) return;
    const sheets = document.adoptedStyleSheets.filter((s) => s !== this.sheet);
    document.adoptedStyleSheets = sheet ? [...sheets, sheet] : sheets;
    this.sheet = sheet;
    this.enabled.set(!!sheet);
  }
  save(text: string, enabled: boolean): void {
    const sheet = enabled ? compileStyles(text) : undefined;
    localStorage.setItem(storageKey, JSON.stringify({ text, enabled }));
    this.text.set(text);
    this.install(sheet);
  }
  disable(): void {
    this.install();
    this.save(this.text(), false);
  }
}
