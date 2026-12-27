import { lazyApp } from "@/os/apps/lazyApp";
import {
  defineApp,
  type AnyAppDefinition,
  type AppDefinition,
} from "@/os/apps/types";

/** A small definition that draws nothing, for a test of the OS. */
export function fakeApp<A>(
  id: string,
  over: Partial<AppDefinition<A>> = {},
): AnyAppDefinition {
  return defineApp<A>({
    id,
    name: id,
    icon: "",
    window: { width: 100, height: 100, resizable: false },
    capabilities: { minimize: true, maximize: false, close: true },
    singleton: true,
    dock: null,
    showInAppGrid: false,
    component: lazyApp<A>(() => Promise.resolve({ default: () => null })),
    ...over,
  });
}
