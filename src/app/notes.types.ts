import type { DesktopAPI } from '../../shared/desktop-api';

export type * from '../../shared/desktop-api';

declare global {
  interface Window {
    electronAPI?: DesktopAPI;
  }
}
