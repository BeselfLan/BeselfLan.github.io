import { Icon } from "@/os/ui/Icon";
import { SvgIcon } from "@/os/ui/SvgIcon";

// The text of every entry icon, so an app that shows them asks for no file
// (ADR-0036). A new file in the folder is picked up by the build. Keep this out
// of every index.ts, or the texts join the first load.
// The whole module, not `import: "default"`: Turbopack 16.4 renames a text
// module's export in a build and still reads it as `default`, so every icon
// fell back to its file. projects.spec.ts sees that; Vitest does not.
const DRAWN = import.meta.glob<{ default: string }>(
  "../../public/icons/entries/*.svg",
  { eager: true, query: "?raw" },
);

/**
 * The picture of an entry icon by its address, as decoration. An SVG of the
 * folder is drawn from the code; any other address is an `<img>`.
 */
export function EntryPicture({ src, size }: { src: string; size: number }) {
  const svg = DRAWN[`../../public${src}`]?.default;
  if (svg === undefined) {
    return <Icon src={src} size={size} className="shrink-0" />;
  }
  return <SvgIcon svg={svg} size={size} />;
}
