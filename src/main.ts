import { selectStorage } from './app/library-key';
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

import { applyLanguage, interfaceLanguage } from './app/language';
async function start() {
  await applyLanguage(interfaceLanguage()).catch(() => {
    interfaceLanguage.set('en');
    document.documentElement.lang = 'en';
  });
  const info = await window.electronAPI?.getLibraryConnection?.().catch(() => undefined);
  if (info) selectStorage(info);
  await bootstrapApplication(App, appConfig);
}
void start().catch((err: unknown) => {
  console.error(err);
});
