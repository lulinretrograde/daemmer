/** What the engine needs from the extension around it. */
export interface Host {
  /** Returns null if the file could not be loaded. */
  loadCss(url: string): Promise<string | null>;
  /** Replaces the rules that have to win against protected page rules. An empty string removes them. */
  overrideStubborn(css: string): void;
  judgeImage(url: string): Promise<ImageVerdict>;
  /** True if the user wants the page darkened even if it is already dark. */
  ignoreOwnDarkMode(): boolean;
  onStatus(status: EngineStatus): void;
}

export type ImageVerdict = 'bright' | 'dark-logo' | 'keep';

export interface EngineStatus {
  alreadyDark: boolean;
  blockedFiles: number;
}
