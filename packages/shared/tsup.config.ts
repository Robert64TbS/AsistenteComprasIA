import { defineConfig } from 'tsup';

// Se publica en ESM (web, Vite) y CommonJS (api, NestJS) con sus tipos.
// En modo watch no se limpia dist/, para que la API no vea el paquete vacío mientras recompila.
export default defineConfig((options) => ({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: !options.watch,
  sourcemap: true,
  target: 'es2023',
}));
