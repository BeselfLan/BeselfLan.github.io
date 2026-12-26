"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AppProps } from "@/os/apps/types";
import { Button } from "@/os/ui/Button";
import { Icon } from "@/os/ui/Icon";
import type { BrowserArgs } from "./index";
import { SiteFrame } from "./SiteFrame";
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

const LINK =
  "shrink-0 whitespace-nowrap rounded-os-sm bg-white/10 px-3 py-1.5 font-medium outline-offset-2 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-os-accent";

export default function BrowserApp({ args, api }: AppProps<BrowserArgs>) {
  const sites = useMemo(
    () => sitesOf(api.content.entries(), window.location.origin),
    [api.content],
  );
  const site = sites.find((s) => s.id === args.site);
  const [reloads, setReloads] = useState(0);

  const title = site?.title;
  useEffect(() => {
    api.setTitle(title === undefined ? "Browser" : `${title} -- Browser`);
  }, [api, title]);

  // A card and Home remove themselves, so focus is parked on what replaces
  // them: never in the frame, which would take the OS's keys.
  const park = useRef(false);
  const homeRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const open = site?.id;
  useEffect(() => {
    if (!park.current) return;
    park.current = false;
    (homeRef.current ?? headingRef.current)?.focus({ preventScroll: true });
  }, [open]);

  const go = (next: BrowserArgs) => {
    park.current = true;
    api.openApp("browser", next);
  };

  if (!site) {
    return (
      <div className="h-full overflow-auto p-6 text-sm text-os-panel-fg">
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-os-accent"
        >
          Project websites
        </h3>
        <p className="mt-1 opacity-80">Pick one to open it here.</p>
        <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-3">
          {sites.map((s) => (
            <Card key={s.id} site={s} onOpen={() => go({ site: s.id })} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col text-sm text-os-panel-fg">
      <div
        data-browser-toolbar=""
        className="flex shrink-0 items-center gap-1 p-1"
      >
        <Button
          ref={homeRef}
          variant="ghost"
          className="h-9 shrink-0"
          aria-label="Home"
          onClick={() => go({})}
        >
          <Icon size={16}>
            <path d="m3 11 9-8 9 8" />
            <path d="M5 10v10h14V10" />
          </Icon>
        </Button>
        <Button
          variant="ghost"
          className="h-9 shrink-0"
          aria-label="Reload"
          onClick={() => setReloads((n) => n + 1)}
        >
          <Icon size={16}>
            <path d="M20 12a8 8 0 1 1-2.3-5.7" />
            <path d="M20 4v5h-5" />
          </Icon>
        </Button>
        <span data-browser-host="" className="min-w-0 flex-1 truncate px-1">
          {site.host}
        </span>
        <a
          href={site.url}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK}
        >
          Open in a new tab
        </a>
      </div>
      {site.note && (
        <p data-browser-note="" className="shrink-0 truncate px-3 pb-1">
          {site.note}
        </p>
      )}
      <SiteFrame key={`${site.id}:${reloads}`} site={site} />
    </div>
  );
}
