import type { Profile } from "@beself/content";
import { useSyncExternalStore } from "react";
import type { ProjectsArgs } from "@/apps/projects";
import { os } from "../store";

// The "Start here" card's copy and state (#165, D1-D3). The desktop's only
// pointer to the apps was the welcome toast, which leaves after 4 s and never
// mentions Experience, a chip inside Projects. Its rows are Projects, Skills,
// Experience and About (#195), and three links sit under them. The card stays on the wallpaper
// until the visitor hides it, and each row opens one app.
//
// Hiding lasts for the browser session (D3): the flag is in sessionStorage, so
// a reload in the same tab keeps it hidden and a new session shows the card
// again. Where storage throws, as it can in some private modes, a memory flag
// takes over and the card stays hidden until the page reloads. This is the
// rule of welcome.ts. The memory flag is read and written only when storage
// fails, so while storage works nothing carries over between remounts.
//
// Projects opens Projects with `{ filter: "all" }` and Experience with
// `{ filter: "experience" }`, and the args are built anew on every click
// (`args` is a factory, not an object). The store
// replaces a window's args on a re-open, and Projects drops the visitor's own
// view only when it gets args that are not `===` the ones it already has. A
// shared constant would be stored once, and a second click, after the visitor
// chose another chip, would do nothing.

export const START_HERE_TITLE = "Start here";
export const START_HERE_HIDDEN_KEY = "beselfos:starthere-hidden";

export interface StartHereRow {
  id: string;
  label: string;
  line: string;
  appId: string;
  /** Builds the args of the open call, afresh each time. */
  args?: () => ProjectsArgs;
}

// The copy of #165's D2 and #195's D1. The strings live here, and the component renders them as
// expressions: an apostrophe typed into JSX text trips react/no-unescaped-entities.
export const START_HERE_ROWS: readonly StartHereRow[] = [
  {
    id: "projects",
    label: "Projects",
    line: "What I've built, with demos and code",
    appId: "projects",
    args: () => ({ filter: "all" }),
  },
  {
    id: "skills",
    label: "Skills",
    line: "Languages, frameworks and tools I use",
    appId: "skills",
  },
  {
    id: "experience",
    label: "Experience",
    line: "The roles I've held",
    appId: "projects",
    args: () => ({ filter: "experience" }),
  },
  {
    id: "about",
    label: "About",
    line: "Who I am, my education and how to reach me",
    appId: "about",
  },
];

/**
 * Opens the row's app through the call the App Grid makes: it opens, restores
 * or raises the window, and it never minimises one. The dock's click is not
 * used, because it minimises an app whose window is focused.
 */
export function openStartHereRow(row: StartHereRow): void {
  if (row.args) os.windows.openApp(row.appId, row.args());
  else os.windows.openApp(row.appId);
}

export interface StartHereLink {
  id: "github" | "linkedin" | "email";
  label: string;
  href: string;
  /** A web page opens a new tab; the mail link does not. */
  newTab: boolean;
}

/**
 * The links under the rows (#195, D2). The addresses come from the profile and
 * are never typed here. LinkedIn is left out when the profile has none.
 */
export function startHereLinks(
  profile: Pick<Profile, "github" | "linkedin" | "email">,
): StartHereLink[] {
  const { github, linkedin, email } = profile;
  const links: StartHereLink[] = [
    { id: "github", label: "GitHub", href: github, newTab: true },
  ];
  if (linkedin) {
    links.push({
      id: "linkedin",
      label: "LinkedIn",
      href: linkedin,
      newTab: true,
    });
  }
  links.push({
    id: "email",
    label: "Email",
    href: `mailto:${email}`,
    newTab: false,
  });
  return links;
}

// Used only when storage throws.
let hiddenInMemory = false;

const listeners = new Set<() => void>();

/** Whether the card is hidden for this session. */
export function isStartHereHidden(): boolean {
  try {
    return (
      hiddenInMemory || sessionStorage.getItem(START_HERE_HIDDEN_KEY) === "1"
    );
  } catch {
    return hiddenInMemory;
  }
}

/** Hides the card for the session, and tells the subscribers. */
export function hideStartHere(): void {
  try {
    sessionStorage.setItem(START_HERE_HIDDEN_KEY, "1");
  } catch {
    hiddenInMemory = true;
  }
  for (const notify of [...listeners]) notify();
}

/** For useSyncExternalStore. Returns its own unsubscribe function. */
export function subscribeStartHere(notify: () => void): () => void {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

/**
 * True while the card is hidden. The server snapshot is "hidden", so nothing
 * is rendered from storage on the server and the first client render matches
 * it; the card then appears, if it should, without a setState in an effect.
 */
export function useStartHereHidden(): boolean {
  return useSyncExternalStore(
    subscribeStartHere,
    isStartHereHidden,
    () => true,
  );
}
