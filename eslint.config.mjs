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
      'api/src/**/*.{ts,tsx}',
      'api/prisma/**/*.ts',
      'api/test/**/*.ts',
      'web/src/**/*.{ts,tsx}',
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
    files: ['web/src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
)
