import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  trailingSlash: true,
  reactStrictMode: true,
  transpilePackages: ["@beself/content"],
  // Stops `next dev` from writing AGENTS.md when it detects a coding agent.
  agentRules: false,
  // Only the site image's build sets this (deploy/web/Dockerfile): CI has
  // already type-checked the commit it deploys (ADR-0030).
  typescript: { ignoreBuildErrors: process.env.SKIP_TYPECHECK === "1" },
  experimental: {
    // There are two pages to generate, and starting more workers costs more
    // than it saves. It does not limit the compiler. Delete it when there are
    // many.
    cpus: 1,
    // The styles are in the HTML: one round trip less before the first paint
    // (ADR-0033). `next dev` still links them.
    inlineCss: true,
  },
  turbopack: {
    rules: {
      // `?raw` imports a file as text, as Vite does in the tests, so an app can
      // carry a folder of SVGs in its code (ADR-0036).
      "*": { condition: { query: "?raw" }, type: "text" },
      // Tailwind runs on global stylesheets only. `as: "*.css"` turns the
      // loader's output into global CSS, so a matched `.module.css` lost its
      // scoping (#86). Modules use Turbopack's own CSS Module handling and
      // plain CSS: the tokens are CSS variables, so they need no Tailwind.
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
        condition: { not: { path: /\.module\.css$/ } },
      },
    },
  },
};

const WITH_DEV_PAGES = ["tsx", "ts", "jsx", "js", "dev.tsx"];

// `page.dev.tsx` is a route under `next dev` and in the test export only, so it
// never ships. The test export (ADR-0031) is this same build with those routes,
// made in the folder `E2E_EXPORT` names, away from `out/`. It skips the type
// check, which `npm run build` and `npm run check` still do.
export default function config(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return { ...nextConfig, pageExtensions: WITH_DEV_PAGES };
  }
  const testExport = process.env.E2E_EXPORT;
  if (!testExport) return nextConfig;
  return {
    ...nextConfig,
    distDir: testExport,
    pageExtensions: WITH_DEV_PAGES,
    typescript: { ignoreBuildErrors: true },
  };
}
