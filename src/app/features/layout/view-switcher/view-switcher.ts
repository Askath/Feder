import { translate } from '../../../language';
import { Component, model } from '@angular/core';

export type ViewMode = 'editor' | 'split' | 'preview';

@Component({
  selector: 'app-view-switcher',
  templateUrl: './view-switcher.html',
})
export class ViewSwitcher {
  protected readonly t = translate;
  readonly mode = model<ViewMode>('split');
}
