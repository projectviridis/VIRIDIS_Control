import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { mergeSettings, type Settings } from '../shared/settings';

/** Nastavení jako JSON v userData. Zápis přes dočasný soubor, aby se při pádu nepoškodilo. */
export class SettingsStore {
  private current: Settings = mergeSettings(null);
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  static at(dir: string): SettingsStore {
    return new SettingsStore(join(dir, 'settings.json'));
  }

  async load(): Promise<Settings> {
    try {
      this.current = mergeSettings(JSON.parse(await fs.readFile(this.file, 'utf8')));
    } catch {
      this.current = mergeSettings(null);
    }
    return this.current;
  }

  get(): Settings {
    return this.current;
  }

  async save(patch: Partial<Settings>): Promise<Settings> {
    this.current = mergeSettings({ ...this.current, ...patch });
    const snapshot = JSON.stringify(this.current, null, 2);
    this.writing = this.writing.then(async () => {
      const tmp = `${this.file}.tmp`;
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, this.file);
    });
    await this.writing.catch(() => undefined);
    return this.current;
  }
}
