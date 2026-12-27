import { Facet } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { vim, Vim } from '@replit/codemirror-vim';

const write = Facet.define<() => void>();
Vim.defineEx('write', 'w', (cm) => {
  const view: unknown = cm.cm6;
  if (!(view instanceof EditorView)) return;
  view.state.facet(write)[0]?.();
});

export function vimMode(save: () => void) {
  return [write.of(save), vim({ status: true })];
}
