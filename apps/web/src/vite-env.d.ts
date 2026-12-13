/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Sin valor, la API se pide al mismo origen (`/api/v1`), detrás de un proxy. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
