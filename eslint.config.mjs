import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["tests/**/*.cjs"],
    rules: {
      // These files intentionally use CommonJS (including Node's `module`
      // object) and must not be linted as Next application modules.
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-this-alias": "off",
      "@next/next/no-assign-module-variable": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The Expo app is not web code and these rules are not its rules — linting
    // it here reports 74 errors about React Native and Metro conventions it
    // should not follow. It is checked by its own `tsc` and `expo export` in
    // `whisper-native/`; see the note in tsconfig.json for the same exclusion.
    "whisper-native/**",
  ]),
]);

export default eslintConfig;
