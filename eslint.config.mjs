import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'api/node_modules/**',
      'web/node_modules/**',
      'blackbox/node_modules/**',
      'dist/**',
      'api/dist/**',
      'web/dist/**',
      'kit-gates/**',
      'blackbox/**',
      'scripts/**',
      'docs/**',
      'api/prisma/migrations/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: [
      'api/src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'api/prisma/**/*.{ts,tsx,mts,cts}',
      'api/test/**/*.{ts,tsx,mts,cts}',
      'web/src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'web/vite.config.ts',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
        },
      ],
    },
  },
  {
    files: ['web/src/**/*.{ts,tsx,jsx}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
)
