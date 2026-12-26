import { inject, Service, signal } from '@angular/core';
import { ELECTRON_API } from '../../electron-api';
import type { AIConfig } from '../../notes.types';

@Service()
export class AISettings {
  private readonly api = inject(ELECTRON_API);
  readonly current = signal<AIConfig>({
    provider: 'off',
    enabled: false,
    engine: 'off',
    scope: 'note',
    apple: false,
  });
  readonly ready = this.load().catch(() => false);

  private async load() {
    const config = await this.api?.aiProvider?.();
    if (config) this.current.set(config);
    return true;
  }

  async save(config: AIConfig, key: string) {
    if (!this.api) throw new Error();
    await this.api.saveAI({ ...config, key });
    const keyProvider =
      config.provider === 'off'
        ? undefined
        : config.provider === 'apple'
          ? config.keyProvider
          : config.provider;
    this.current.set({ ...config, keyProvider });
  }
}
