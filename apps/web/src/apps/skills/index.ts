import { lazyApp } from "@/os/apps/lazyApp";
import { isContentId, linkParams } from "@/os/apps/linkParams";
import { defineApp } from "@/os/apps/types";
import { isTabId, type TabId } from "./tabs";

// The Skills definition (plan 6.1). It keeps the values of the placeholder,
// the default export made with defineApp and the id "skills", because
// os/apps/registry.ts depends on both. registry.ts imports this file into the
// page's first chunk, so it imports only what that chunk can carry: the app
// loader, the link codec, the contract and the type-only tabs. The component
// and the pointer maths stay out.
//
// The deep link (D16) carries both args: `?app=skills&item=<id>` opens the
// panel of that skill, and `&tab=<tab>` starts on that tab
// (os/apps/linkParams.ts). The lead's page.test.tsx expects
// `/?app=skills&item=python` to arrive as exactly `{ item: "python" }` and to
// keep that URL, and deepLink.test.ts expects `format({})` to be `{}`: a
// default `tab` written here would break both.

/**
 * `item` is the skill whose panel opens; `tab` is the tab to start on.
 * `viewFor` (tabs.ts) turns them into the starting view.
 */
export interface SkillsArgs {
  item?: string;
  tab?: TabId;
}

export default defineApp<SkillsArgs>({
  id: "skills",
  name: "Skills",
  icon: "/icons/apps/skills.svg",
  window: { width: 1000, height: 620, resizable: false },
  capabilities: { minimize: true, maximize: false, close: true },
  singleton: true,
  dock: { pinned: true, order: 2 },
  showInAppGrid: true,
  defaultArgs: {},
  component: lazyApp(() => import("./SkillsApp")),
  deepLink: linkParams<SkillsArgs>({ item: isContentId, tab: isTabId }),
});
