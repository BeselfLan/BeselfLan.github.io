import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

// The local cache keys on each file and on this config, not on the versions of
// all plugins. A hash of the lockfile as a setting drops it on any upgrade.
const lockfile = createHash("sha256")
  .update(readFileSync(new URL("../../package-lock.json", import.meta.url)))
  .digest("hex");

// In flat config a later `no-restricted-imports` replaces an earlier one for the
// same file, it does not add to it. So each block below states everything that
// holds for its files, from these constants.

// Plan 3.4: only src/os may import the store. An app reaches the OS through
// AppApi, so the OS can change without touching apps. The pattern catches
// "@/os/store", "@/os/store/windows" and "../../os/store".
const STORE = {
  regex: "(^@/|/)os/store(/|$)",
  message: "Apps reach the OS only through AppApi (plan 3.4).",
};

// What must not reach the browser (ADR-0033).
const SHIPPED_PATHS = [
  {
    name: "motion/react",
    allowImportNames: [
      "AnimatePresence",
      "MotionConfig",
      "useIsPresent",
      "useReducedMotionConfig",
    ],
    allowTypeImports: true,
    message: "Animate with `m` from motion/react-m (ADR-0033).",
  },
];
const SHIPPED_PATTERNS = [
  {
    regex: "^zod(/|$)",
    message:
      "Zod does not ship: content is parsed at build time, and the browser uses small guards (ADR-0033).",
  },
  {
    // gpt2.ts is the exception: it imports nothing (gpt2.test.ts checks that).
    regex: "(^@beself/content/(?!gpt2$)|packages/content/src/)",
    allowTypeImports: true,
    message:
      "Only types: a value from here can bring Zod along. Import from @beself/content (ADR-0033).",
  },
  {
    regex:
      "(^motion$|^motion/(?!(react|react-m)$)|^(framer-motion|motion-dom)(/|$))",
    allowTypeImports: true,
    message: "Use motion/react and motion/react-m only (ADR-0033).",
  },
];

// An `m` element ignores a prop whose feature OsMotion does not load, silently.
const UNLOADED_PROPS = {
  selector:
    "JSXOpeningElement[name.object.name='m'] > JSXAttribute[name.name=/^(layout|drag|while|viewport|onHover|onTap|onPan|onDrag|onViewport|onLayoutAnimation|onBeforeLayout)/]",
  message:
    "OsMotion does not load this feature, so the prop does nothing. Add the feature in os/ui/OsMotion.tsx first.",
};

const TESTS = ["src/**/*.test.{ts,tsx}"];

const eslintConfig = defineConfig([
  { settings: { lockfile } },
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
    "coverage/**",
  ]),
  {
    files: ["src/apps/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [STORE] }] },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: TESTS,
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: SHIPPED_PATHS, patterns: SHIPPED_PATTERNS },
      ],
      "no-restricted-syntax": ["error", UNLOADED_PROPS],
    },
  },
  {
    files: ["src/apps/**/*.{ts,tsx}"],
    ignores: TESTS,
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: SHIPPED_PATHS, patterns: [STORE, ...SHIPPED_PATTERNS] },
      ],
    },
  },
  prettier,
]);

export default eslintConfig;
