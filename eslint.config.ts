import { includeIgnoreFile } from '@eslint/compat';
import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import prettier from 'eslint-config-prettier';
import storybook from 'eslint-plugin-storybook';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import { fileURLToPath } from 'node:url';
import ts from 'typescript-eslint';

const gitignorePath = fileURLToPath(new URL('./.gitignore', import.meta.url));

export default [
    includeIgnoreFile(gitignorePath),
    js.configs.recommended,
    ...ts.configs.recommended,
    ...svelte.configs.recommended,
    prettier,
    ...svelte.configs.prettier,
    ...storybook.configs['flat/recommended'],
    {
        plugins: {
            '@stylistic': stylistic
        }
    },
    {
        ignores: [
            'build/',
            '.svelte-kit/',
            'dist/',
            'static-generated/',
            'node_modules/',
            'storybook-static/',
            'src/shared/game-bindings/',
            'src/shared/stream-client/'
        ]
    },
    {
        languageOptions: {
            globals: { ...globals.browser, ...globals.node }
        },
        rules: {
            // typescript-eslint strongly recommend that you do not use the no-undef lint rule on TypeScript projects.
            // see: https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors
            'no-undef': 'off',

            // Allow unused variables that start with _
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    args: 'all',
                    argsIgnorePattern: '^_',
                    caughtErrors: 'all',
                    caughtErrorsIgnorePattern: '^_',
                    destructuredArrayIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    ignoreRestSiblings: true
                }
            ],
            '@stylistic/quotes': ['error', 'single'],
            'svelte/no-navigation-without-resolve': ['warn']
        }
    },
    {
        files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
        languageOptions: {
            parserOptions: {
                projectService: true,
                extraFileExtensions: ['.svelte'],
                parser: ts.parser
            }
        },
        rules: {
            '@typescript-eslint/no-misused-promises': 'error'
        }
    },
    {
        // Commands that need a session are used through their guarded wrappers, see `guarded` in src/lib/utils/_remote.ts.
        files: ['src/**/*.{ts,svelte}'],
        ignores: ['src/**/*.commands.ts'],
        rules: {
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['**/*.commands.remote'],
                            message:
                                'Import the command from the matching <feature>.commands.ts (add it there), so an expired session (401) sends the user to login.'
                        }
                    ]
                }
            ]
        }
    },
    {
        files: ['**/*.stories.svelte', 'src/storybook/**', '.storybook/**/*.ts'],
        rules: {
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    paths: [
                        {
                            name: '@storybook/svelte',
                            message:
                                'Do not import the renderer package directly - use the framework package @storybook/sveltekit.'
                        }
                    ]
                }
            ]
        }
    }
];
