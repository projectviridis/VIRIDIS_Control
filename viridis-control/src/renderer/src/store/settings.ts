import { create } from 'zustand';
import { setFormatLang } from '../lib/format';
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from '@shared/settings';

interface SettingsState {
  settings: Settings;
  loaded: boolean;
  load(): Promise<void>;
  /** Okamžitě změní stav v UI a uloží s krátkým zpožděním (slidery by jinak zapisovaly na disk při každém pohybu). */
  update(patch: Partial<Settings>): void;
}

let pending: Partial<Settings> = {};
let timer: ReturnType<typeof setTimeout> | null = null;

export const useSettings = create<SettingsState>((set, get) => ({
  settings: structuredClone(DEFAULT_SETTINGS),
  loaded: false,
  async load() {
    const stored = await window.viridis.getSettings();
    set({ settings: mergeSettings(stored), loaded: true });
  },
  update(patch) {
    set({ settings: { ...get().settings, ...patch } });
    pending = { ...pending, ...patch };
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const toSave = pending;
      pending = {};
      timer = null;
      void window.viridis.saveSettings(toSave);
    }, 300);
  },
}));

// Jazyk formátování čísel se přepíná synchronně se stavem (listener běží dřív než překreslení Reactu).
useSettings.subscribe((state) => setFormatLang(state.settings.language));
