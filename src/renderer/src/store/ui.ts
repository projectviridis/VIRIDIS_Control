import { create } from 'zustand';
import type { MsgKey } from '@shared/i18n';

export type Screen = 'home' | 'dive' | 'review';
export type DrawerTab = 'mixer' | 'pid' | 'calibration' | 'controls' | 'camera' | 'link' | 'physics';

export const DRAWER_TABS: { id: DrawerTab; label: MsgKey; /** Jen v simulátoru. */ simOnly?: boolean }[] = [
  { id: 'mixer', label: 'tab.mixer' },
  { id: 'pid', label: 'tab.pid' },
  { id: 'calibration', label: 'tab.calibration' },
  { id: 'controls', label: 'tab.controls' },
  { id: 'camera', label: 'tab.camera' },
  { id: 'link', label: 'tab.link' },
  { id: 'physics', label: 'tab.physics', simOnly: true },
];

interface UiState {
  screen: Screen;
  drawerOpen: boolean;
  drawerTab: DrawerTab;
  helpOpen: boolean;
  /** Probíhá přiřazování klávesy – běžné ovládání je pozastavené. */
  capturingKey: boolean;
  /** Uzel modelu vybraný klikem v digitálním dvojčeti (pro přemapování trysky). */
  selectedNode: string | null;
  /** Mise otevřená v rozboru (obrazovka 02). */
  reviewId: string | null;
  setScreen(s: Screen): void;
  openReview(id: string): void;
  closeReview(): void;
  toggleDrawer(): void;
  openDrawer(tab?: DrawerTab): void;
  closeDrawer(): void;
  setTab(t: DrawerTab): void;
  setHelp(open: boolean): void;
  setCapturingKey(v: boolean): void;
  selectNode(node: string | null): void;
}

export const useUi = create<UiState>((set) => ({
  screen: 'home',
  drawerOpen: false,
  drawerTab: 'mixer',
  helpOpen: false,
  capturingKey: false,
  selectedNode: null,
  reviewId: null,
  setScreen: (screen) => set({ screen }),
  openReview: (reviewId) => set({ screen: 'review', reviewId }),
  closeReview: () => set({ screen: 'home', reviewId: null }),
  toggleDrawer: () => set((s) => ({ drawerOpen: !s.drawerOpen })),
  openDrawer: (tab) => set((s) => ({ drawerOpen: true, drawerTab: tab ?? s.drawerTab })),
  closeDrawer: () => set({ drawerOpen: false }),
  setTab: (drawerTab) => set({ drawerTab }),
  setHelp: (helpOpen) => set({ helpOpen }),
  setCapturingKey: (capturingKey) => set({ capturingKey }),
  selectNode: (selectedNode) => set({ selectedNode }),
}));
