// Which apps the site has, read from a checkout's registry, so that a new app is
// measured without an edit here. Plain Node cannot load the registry (.tsx and
// the `@` alias), so Vite does.
import { join, resolve } from "node:path";
import { createServer } from "vite";

/** The checkout this file is in. */
export const ROOT = resolve(import.meta.dirname, "../../..");

export interface AppInfo {
  id: string;
  name: string;
  /** How a visitor opens it from the desktop. null: only by its link. */
  control: "dock" | "grid" | "elsewhere" | null;
  hasLink: boolean;
}

/**
 * Apps with no dock icon and no tile, opened by a button inside another app:
 * the link that shows the button, and the button's text.
 */
export const ELSEWHERE: Record<string, { query: string; button: string }> = {
  "video-player": {
    query: "app=projects&item=deadknight",
    button: "Play demo",
  },
};

/** What is read of an AppDefinition. */
export interface Definition {
  id: string;
  name: string;
  dock: object | null;
  showInAppGrid: boolean;
  deepLink?: object;
}

export function describeApps(apps: readonly Definition[]): AppInfo[] {
  return apps.map((app) => ({
    id: app.id,
    name: app.name,
    control:
      app.dock !== null
        ? "dock"
        : app.showInAppGrid
          ? "grid"
          : app.id in ELSEWHERE
            ? "elsewhere"
            : null,
    hasLink: app.deepLink !== undefined,
  }));
}

export async function readRegistry(root: string): Promise<AppInfo[]> {
  const web = join(root, "apps/web");
  const vite = await createServer({
    configFile: false,
    root: web,
    cacheDir: join(import.meta.dirname, "../.work/vite"),
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": join(web, "src") } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  try {
    const module = await vite.ssrLoadModule("/src/os/apps/registry.ts");
    return describeApps(module.apps as Definition[]);
  } finally {
    // Left open, it keeps the command from ending.
    await vite.close();
  }
}
