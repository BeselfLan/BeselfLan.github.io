"use client";

import { useId, useMemo } from "react";
import type { AppProps } from "@/os/apps/types";
import { Icon } from "@/os/ui/Icon";
import type { BrowserArgs } from "./index";
import { sitesOf, type Site } from "./sites";

// The Browser's panel (#197). The window's args are the only record of which
// site is open, so the deep link in the address bar follows by itself. A site
// that is not in the list, for any reason, is the start page.

function Card({ site, onOpen }: { site: Site; onOpen: () => void }) {
  const id = useId();
  return (
    <button
      type="button"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-intro`}
      onClick={onOpen}
      className="flex items-start gap-3 rounded-os-md bg-white/5 p-4 text-left outline-offset-2 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-os-accent"
    >
      <Icon src={site.icon} size={48} className="shrink-0" />
      <span className="flex min-w-0 flex-col gap-1">
        <span id={`${id}-title`} className="font-semibold">
          {site.title}
        </span>
        <span id={`${id}-intro`} className="opacity-80">
          {site.intro}
        </span>
      </span>
    </button>
  );
}

export default function BrowserApp({ args, api }: AppProps<BrowserArgs>) {
  const sites = useMemo(
    () => sitesOf(api.content.entries(), window.location.origin),
    [api.content],
  );
  return (
    <div className="h-full overflow-auto p-6 text-sm text-os-panel-fg">
      <h3 className="text-lg font-semibold">Project websites</h3>
      <p className="mt-1 opacity-80">Pick one to open it here.</p>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-3">
        {sites.map((site) => (
          <Card
            key={site.id}
            site={site}
            onOpen={() => api.openApp("browser", { site: site.id })}
          />
        ))}
      </div>
    </div>
  );
}
