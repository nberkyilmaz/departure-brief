/// <reference types="vite/client" />

/** The build-time switches this app reads, so a typo in one is a type error. */
interface ImportMetaEnv {
  /** `1` in the public build: no API; the page judges the reports itself. */
  readonly VITE_DEMO?: string;
  /**
   * The relay's address, in the public build. Set, the page fetches live
   * weather through it on every load and falls back to the recorded
   * reports if it cannot; unset or empty, it carries the recorded ones only.
   */
  readonly VITE_RELAY?: string;
  /**
   * The API's address, in the public build. Set, a live briefing can be
   * saved there and shared by link; unset, saving is not offered and
   * everything else works as before.
   */
  readonly VITE_API?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv & { readonly BASE_URL: string };
}
