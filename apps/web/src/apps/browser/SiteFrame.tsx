"use client";

import { useEffect, useRef, useState } from "react";
import type { Site } from "./sites";

// One load of one site. The parent remounts it, by its key, to change site or
// to reload: changing `src` would add a step to the browser's Back button.
//
// A page cannot tell that a site refused to load. All it hears is our own
// policy blocking a frame, as a `frame-src` violation on the document: before
// the site has loaded that is the site itself, and after it a link that left it.
// Chromium reports a blocked first load as a `load` and then the violation some
// ms later, so the site counts as loaded only a while after its first `load`.

// Never allow-top-navigation: a framed site must not move the portfolio away.
// allow-scripts with allow-same-origin is safe only because a framed site's
// origin is never ours, which `sitesOf` enforces.
const SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

/** How long before the loading line suggests a new tab. */
const SLOW_MS = 8000;

/** Nobody presses a link in a site this soon after its first load. */
const SETTLE_MS = 500;

type Phase = "loading" | "slow" | "loaded" | "left" | "blocked";

function sentence(phase: Phase, title: string): string | null {
  switch (phase) {
    case "loading":
      return `Loading ${title}...`;
    case "slow":
      return "Still loading. You can open it in a new tab.";
    case "left":
      return `That link leaves ${title}. Reload to go back.`;
    case "blocked":
      return "This site cannot be shown here. Open it in a new tab.";
    case "loaded":
      return null;
  }
}

/** These two stay until the frame is remounted. */
const isFinal = (phase: Phase) => phase === "left" || phase === "blocked";

export function SiteFrame({ site }: { site: Site }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const loaded = useRef(false);
  const settle = useRef<number | undefined>(undefined);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setPhase((p) => (p === "loading" ? "slow" : p)),
      SLOW_MS,
    );
    const onViolation = (e: SecurityPolicyViolationEvent) => {
      if (e.effectiveDirective !== "frame-src") return;
      setPhase(loaded.current ? "left" : "blocked");
    };
    document.addEventListener("securitypolicyviolation", onViolation);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(settle.current);
      document.removeEventListener("securitypolicyviolation", onViolation);
    };
  }, []);

  const text = sentence(phase, site.title);
  return (
    <div className="relative min-h-0 flex-1">
      <iframe
        // Before `src`: a load must never start without its sandbox.
        sandbox={SANDBOX}
        referrerPolicy="strict-origin-when-cross-origin"
        src={site.url}
        title={site.title}
        onLoad={() => {
          settle.current ??= window.setTimeout(() => {
            loaded.current = true;
          }, SETTLE_MS);
          setPhase((p) => (isFinal(p) ? p : "loaded"));
        }}
        className="block size-full border-0 bg-white"
      />
      <div
        role="status"
        className="pointer-events-none absolute inset-x-0 top-2 flex justify-center px-2"
      >
        {text !== null && (
          <p className="rounded-os-sm bg-os-panel px-3 py-1.5 text-center text-os-panel-fg shadow-os-popover">
            {text}
          </p>
        )}
      </div>
    </div>
  );
}
