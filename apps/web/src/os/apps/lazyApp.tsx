import {
  createElement,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { loadOnce } from "../../lib/loadOnce";
import type { AppComponent, AppProps } from "./types";

// Nothing here reads `window` at import: the app definitions call `lazyApp` at
// module level, and they are loaded on the server too.

/**
 * An app's `component`, whose code is downloaded on first use or by
 * `preload()`. When the code is there the app renders in the same commit as
 * its window. Until then the window shows a skeleton, and the app replaces it
 * as soon as the download ends.
 *
 * It is not `React.lazy`, for two reasons (ADR-0032): React holds what replaces
 * a Suspense fallback for 300 ms, and `lazy` keeps a failed import for good.
 *
 * An app that suspends by itself brings its own `Suspense`.
 */
export function lazyApp<Args>(
  load: () => Promise<{ default: ComponentType<AppProps<Args>> }>,
): AppComponent<Args> {
  let code: ComponentType<AppProps<Args>> | null = null;
  const listeners = new Set<() => void>();

  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  };
  const read = () => code;

  const preload = loadOnce(async () => {
    code = (await load()).default;
    for (const notify of [...listeners]) notify();
  });

  function App(props: AppProps<Args>) {
    // An external store, so that code which lands between this render and the
    // effects is seen too: React reads the value again when it subscribes.
    const Loaded = useSyncExternalStore(subscribe, read, read);
    // State of one mounted window. A failed early download never reaches a
    // later open, and a window that has closed hears nothing.
    const [failure, setFailure] = useState<{ error: unknown } | null>(null);

    useEffect(() => {
      if (Loaded) return undefined;
      let mounted = true;
      preload().catch((error: unknown) => {
        if (mounted) setFailure({ error });
      });
      return () => {
        mounted = false;
      };
    }, [Loaded]);

    if (failure) throw failure.error;
    // createElement: `<Loaded />` trips react-hooks/static-components, because
    // the value comes from a call. It is the same component on every render.
    return Loaded ? (
      createElement(Loaded, props)
    ) : (
      <div
        data-app-skeleton=""
        aria-busy="true"
        className="h-full w-full animate-pulse bg-white/5"
      />
    );
  }

  return Object.assign(App, { preload });
}
