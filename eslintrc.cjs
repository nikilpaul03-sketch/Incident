const babelParser = require('@babel/eslint-parser');
const tsPreset = require('@babel/preset-typescript');
const reactPreset = require('@babel/preset-react');
const js = require('@eslint/js');
const react = require('eslint-plugin-react');
const reactHooks = require('eslint-plugin-react-hooks');

module.exports = [
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          presets: [tsPreset.default || tsPreset, reactPreset.default || reactPreset],
        },
      },
    },
    plugins: {
      react,
      'react-hooks': reactHooks,
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      'react/prop-types': 'off',
      'react/react-in-jsx-scope': 'off',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    ignores: [
      'node_modules/',
      'dist/',
      'server.js',
      '*.js',
      '!eslint.config.js',
      'bun.lock',
      '.bun',
      'drizzle/',
      '.env*',
    ],
  }
];
