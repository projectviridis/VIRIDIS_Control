/// <reference types="vite/client" />
import type { ViridisApi } from '@shared/ipc';

declare global {
  interface Window {
    viridis: ViridisApi;
  }
}
