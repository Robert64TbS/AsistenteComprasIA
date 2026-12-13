// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import boundaries from 'eslint-plugin-boundaries';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'apps/api/src/infrastructure/prisma/generated/**',
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      'scripts/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // DEVELOPMENT_GUIDELINES.md §2: prohibido `any`; para datos externos, `unknown` + zod.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['**/*.mjs', '**/*.config.ts'],
    ...tseslint.configs.disableTypeChecked,
  },

  // ─── API (NestJS) ───
  {
    files: ['apps/api/**/*.ts'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      // Nest usa clases vacías con decoradores (@Module) y DI por constructor.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      // Falso positivo con las opciones de NestFactory.create, que se tipan como clases.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
    },
  },
  {
    // Límites entre módulos (ARCHITECTURE.md §1): un módulo solo se usa a través de su
    // fachada (*.module.ts / *.service.ts); nadie importa internal/, domain/ ni dto/ de otro.
    // common/ e infrastructure/ no dependen de módulos de dominio. Los archivos raíz de src/
    // (main.ts, app.module.ts, setup-app.ts) son la raíz de composición y pueden importar todo.
    files: ['apps/api/src/**/*.ts'],
    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: { project: 'apps/api/tsconfig.json' },
      },
      'boundaries/include': ['apps/api/src/**/*'],
      'boundaries/elements': [
        { type: 'module', pattern: 'apps/api/src/modules/*', capture: ['name'] },
        { type: 'common', pattern: 'apps/api/src/common' },
        { type: 'infrastructure', pattern: 'apps/api/src/infrastructure' },
        { type: 'config', pattern: 'apps/api/src/config' },
      ],
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            {
              from: { element: { type: 'module' } },
              allow: { to: { element: { type: ['common', 'infrastructure', 'config'] } } },
            },
            {
              // Otro módulo solo se usa por su fachada, nunca por internal/, domain/ o dto/.
              from: { element: { type: 'module' } },
              allow: {
                to: {
                  element: {
                    type: 'module',
                    fileInternalPath: ['*.module.ts', '*.service.ts', '*.constants.ts', 'index.ts'],
                  },
                },
              },
            },
            {
              from: { element: { type: 'infrastructure' } },
              allow: { to: { element: { type: ['infrastructure', 'common', 'config'] } } },
            },
            {
              from: { element: { type: 'common' } },
              allow: { to: { element: { type: 'common' } } },
            },
            {
              from: { element: { type: 'config' } },
              allow: { to: { element: { type: 'config' } } },
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/**/*.spec.ts', 'apps/api/**/*.e2e-spec.ts', 'apps/api/test/**/*.ts'],
    languageOptions: { globals: { ...globals.jest } },
    rules: {
      '@typescript-eslint/unbound-method': 'off',
    },
  },

  // ─── Web (React) ───
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },

  prettier,
);
