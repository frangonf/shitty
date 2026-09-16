/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SHITTY_TEST_HOST?: string;
  readonly VITE_SHITTY_TEST_USERNAME?: string;
  readonly VITE_SHITTY_TEST_PORT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
