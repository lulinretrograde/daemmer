import type { ImageVerdict, PaletteColor } from '../engine';
import type { Theme } from '../engine/color';

/** From the page to the service worker. */
export type WorkerRequest =
  | { type: 'load-css'; url: string }
  | { type: 'judge-image'; url: string }
  | { type: 'override-stubborn'; css: string; previous: string };

export interface WorkerAnswers {
  'load-css': string | null;
  'judge-image': ImageVerdict;
  'override-stubborn': void;
}

/** From the popup to the page. */
export type PageRequest = { type: 'status' } | { type: 'preview'; theme: Theme };

export interface PageStatus {
  state: 'loading' | 'dark' | 'off' | 'already-dark' | 'filter';
  blockedFiles: number;
  palette: PaletteColor[];
}
