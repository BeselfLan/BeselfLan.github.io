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
  turbopack: {
    rules: {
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
