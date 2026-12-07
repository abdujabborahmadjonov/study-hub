import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // The effects flagged here read browser-only state after mount (theme class,
      // localStorage, the clock) or mark a fetch as loading. Deriving those during
      // render would break server rendering, so the pattern is intentional.
      "react-hooks/set-state-in-effect": "off",
      // A full page load to /login is intended when the session has expired.
      "@next/next/no-location-assign-relative-destination": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
