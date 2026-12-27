// @vitest-environment node
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Plan 3.4: apps reach the OS only through AppApi, so nothing under src/apps
// may import the store. The ESLint Node API loads the whole Next config, which
// takes a few seconds.

const cwd = fileURLToPath(new URL("../../..", import.meta.url));
const eslint = new ESLint({ cwd });

/** The no-restricted-imports reports for `code`, as if it lived at `file`. */
async function restricted(code: string, file: string) {
  const [result] = await eslint.lintText(code, { filePath: join(cwd, file) });
  return result.messages.filter((m) => m.ruleId === "no-restricted-imports");
}

const APP_FILE = "src/apps/demo/x.ts";
const OS_FILE = "src/os/demo/x.ts";

describe("apps cannot import the store", () => {
  it("in their tests either", async () => {
    expect(
      await restricted(
        'import { os } from "@/os/store";',
        "src/apps/x.test.ts",
      ),
    ).toHaveLength(1);
  }, 30_000);

  it.each([
    'import { os } from "@/os/store";',
    'import { os } from "../../os/store";',
    'import { os } from "../../../os/store/windows";',
    'import { useOS } from "@/os/store/shell";',
    'export { os } from "@/os/store";',
  ])(
    "%s from an app is reported",
    async (code) => {
      const found = await restricted(code, APP_FILE);
      expect(found).toHaveLength(1);
      expect(found[0].message).toContain("AppApi");
    },
    30_000,
  );

  it("the same import from the OS is not", async () => {
    expect(
      await restricted('import { os } from "@/os/store";', OS_FILE),
    ).toEqual([]);
  }, 30_000);

  it.each([
    'import { Button } from "@/os/ui/Button";',
    'import { defineApp } from "@/os/apps/types";',
    'import { useWindowVisible } from "@/os/window/useWindowVisible";',
    'import { thing } from "./store";',
  ])(
    "%s from an app is allowed",
    async (code) => {
      expect(await restricted(code, APP_FILE)).toEqual([]);
    },
    30_000,
  );
});

// ADR-0033: what must not ship, or does nothing once shipped.
const TEST_FILE = "src/os/demo/x.test.ts";

async function reports(code: string, file: string) {
  const [result] = await eslint.lintText(code, { filePath: join(cwd, file) });
  return result.messages.filter(
    (m) =>
      m.ruleId === "no-restricted-imports" ||
      m.ruleId === "no-restricted-syntax",
  );
}

const element = (prop: string) =>
  `export const x = <m.div ${prop}={undefined} />;`;

describe.each([
  ["an OS file", "src/os/demo/x.tsx"],
  ["an app file", "src/apps/demo/x.tsx"],
])("what ships, from %s", (_name, file) => {
  it.each([
    'import { z } from "zod";',
    'import { z } from "zod/v4";',
    'import { ContentSchema } from "@beself/content/schema";',
    'import { validContent } from "@beself/content/validate";',
    'import { x } from "@beself/content/gpt2x";',
    'export * from "@beself/content/schema";',
    'import { x } from "../../../../../packages/content/src/schema";',
    'import { motion } from "motion/react";',
    'import { domAnimation } from "motion/react";',
    'import * as all from "motion/react";',
    'import { animate } from "motion";',
    'import { motion } from "motion/react-client";',
    'import { motion } from "framer-motion";',
    'import { frame } from "motion-dom";',
    element("layout"),
    element("layoutId"),
    element("drag"),
    element("dragConstraints"),
    element("whileHover"),
    element("whileInView"),
    element("onHoverStart"),
    element("onTap"),
    element("onPan"),
    element("onDragEnd"),
    element("onViewportEnter"),
    element("viewport"),
    element("onLayoutAnimationComplete"),
    element("onBeforeLayoutMeasure"),
  ])(
    "%s is reported once",
    async (code) => {
      expect(await reports(code, file)).toHaveLength(1);
    },
    30_000,
  );

  it.each([
    'import { AnimatePresence, MotionConfig } from "motion/react";',
    'import { useIsPresent, useReducedMotionConfig } from "motion/react";',
    'import type { Variants } from "motion/react";',
    'import * as m from "motion/react-m";',
    'import { content } from "@beself/content";',
    'import type { Content } from "@beself/content/schema";',
    'import { LIMITS } from "@beself/content/gpt2";',
    element("animate"),
    element("onAnimationComplete"),
    "export const x = <div onDragStart={undefined} />;",
  ])(
    "%s is allowed",
    async (code) => {
      expect(await reports(code, file)).toEqual([]);
    },
    30_000,
  );
});

it("a test file may import Zod and the schemas", async () => {
  const code =
    'import { z } from "zod";\nimport { ContentSchema } from "@beself/content/schema";';
  expect(await reports(code, TEST_FILE)).toEqual([]);
}, 30_000);
