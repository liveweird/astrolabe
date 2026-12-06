import js from '@eslint/js'
import globals from 'globals'
import sonarjs from 'eslint-plugin-sonarjs'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// The e2e workspace's quality gate — the sibling of web/eslint.config.js:
// zero findings, no baseline, one commented override per deliberate idiom.
export default defineConfig([
  globalIgnores(['node_modules', 'playwright-report', 'test-results', '.playwright']),
  {
    files: ['**/*.ts', '**/*.mjs'],
    extends: [js.configs.recommended, tseslint.configs.recommended, sonarjs.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      // The suite drives a local compose stack named through the E2E_* variables — the demo is plain HTTP by design.
      'sonarjs/no-clear-text-protocols': 'off',
      // Test titles are literal sentences mirrored verbatim by the scenario files (scenarios/README.md).
      'sonarjs/parameterized-tests': 'off',
      // The seed admin's demo password is the documented compose credential, not a secret.
      'sonarjs/no-hardcoded-passwords': 'off',
      // Mantine's Switch/Checkbox/SegmentedControl inputs are visually hidden; `force: true` on
      // them is the documented idiom (mfa.spec.ts), never a way around a disabled control.
      'sonarjs/no-forced-browser-interaction': 'off',
      // A journey test is one long function by design (numbered user steps); backstops only.
      'sonarjs/cognitive-complexity': ['error', 25],
      complexity: ['error', 30],
      'max-lines-per-function': ['error', { max: 250, skipBlankLines: true, skipComments: true }],
      'max-depth': ['error', 5],
      'max-params': ['error', 6],
    },
  },
  {
    // The accessibility specs (four files since Astrolabe WHY 4, so the workers share the axe sweep). accessibility-detail.spec.ts keeps ONE `describe` ("detail pages and overlays") for the API-seeded
    // fixture (team + plan) and every page scan that reads it, because they all share the beforeAll/afterAll seed. The seeding itself lives in tests/accessibilityWorld.ts, so the describe holds only
    // its scans: 253 lines measured 2026-12-06, under this 300 backstop with room for about two more registered scans. A backstop, not a licence to grow: a page that needs a world of its own gets
    // its own describe (the person, baseline, proposal, Jira and outline describes already do).
    // `sonarjs/assertions-in-tests` is off for them: a scan ends in the shared `scan()` of tests/accessibilityShared.ts, whose `expect` the rule cannot follow across a file.
    files: ['tests/accessibility*.spec.ts'],
    rules: {
      'max-lines-per-function': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
      'sonarjs/assertions-in-tests': 'off',
    },
  },
])
