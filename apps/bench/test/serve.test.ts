import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "../src/registry.ts";
import { localCaddyfile } from "../src/serve.ts";

const real = readFileSync(join(ROOT, "deploy/web/Caddyfile"), "utf8");

describe("the Caddyfile of a local run", () => {
  it("changes the global options and the address line, and nothing else", () => {
    // Put the two old lines back where the new ones are: the file must be as it was.
    const restored = localCaddyfile(real)
      .replace(
        "\tauto_https disable_redirects\n\tskip_install_trust\n\tservers {\n\t\tprotocols h1 h2\n\t}\n",
        "\tauto_https off\n",
      )
      .replace("https://localhost:8443 {\n\ttls internal\n", ":8080 {\n");
    expect(restored).toBe(real);
  });

  it.each([":8080 {", "\tauto_https off"])("throws without %j", (line) => {
    expect(() => localCaddyfile(real.replace(line, ""))).toThrow(
      "the Caddyfile has no line",
    );
  });
});
