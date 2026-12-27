import { computed, signal } from '@angular/core';
let german: Record<string, string> = {};

export type Language = 'system' | 'en' | 'de';
const key = 'feder.interfaceLanguage';
const saved = localStorage.getItem(key);
export const interfaceLanguage = signal<Language>(
  saved === 'en' || saved === 'de' ? saved : 'system',
);
export function resolveLanguage(choice: Language, system: string) {
  return choice === 'system' ? (/^de(?:-|$)/i.test(system) ? 'de' : 'en') : choice;
}
export const locale = computed(() => resolveLanguage(interfaceLanguage(), navigator.language));

export function translate(message: string | null | undefined): string {
  if (!message) return '';
  return locale() === 'de' && Object.hasOwn(german, message) ? german[message] : message;
}

export async function applyLanguage(choice: Language) {
  const language = resolveLanguage(choice, navigator.language);
  if (language === 'de') german = (await import('../../electron/main/de.json')).default;
  await window.electronAPI?.setLanguage?.(language);
  localStorage.setItem(key, choice);
  interfaceLanguage.set(choice);
  document.documentElement.lang = language;
}
