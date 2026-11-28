// https://docs.expo.dev/guides/using-eslint/
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  globalIgnores(['android/*', 'ios/*', '.expo/*', 'dist/*']),
  {
    // The engine runs the same on Node in the tests and on the phone: it reaches the platform only through ports.
    files: ['src/engine/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-*', 'expo', 'expo-*', '@expo/*'],
              message: 'The engine is platform-free: reach the platform through a port.',
            },
            { group: ['@/*', '../*'], message: 'The engine imports only its own modules.' },
          ],
        },
      ],
    },
  },
  {
    // Every string the user reads comes from the English and French dictionaries.
    files: ['src/app/**/*.tsx', 'src/ui/**/*.tsx'],
    rules: {
      'react/jsx-no-literals': ['error', { noStrings: true, ignoreProps: true }],
    },
  },
]);
