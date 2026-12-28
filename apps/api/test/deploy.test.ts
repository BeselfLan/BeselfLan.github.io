import { execFile, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const base = join(root, "deploy/docker-compose.yml");
const local = join(root, "deploy/docker-compose.local.yml");
const edge = join(root, "deploy/docker-compose.edge.yml");
const web = join(root, "deploy/docker-compose.web.yml");
const gpt2 = join(root, "deploy/docker-compose.gpt2.yml");
const read = (file: string) => readFileSync(join(root, file), "utf8");

// The files under a folder that the repository tracks or would add: a new file
// counts before it is committed, and a developer's own ignored deploy/.env does
// not.
function listed(dir: string): string[] {
  const run = spawnSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--", dir],
    { cwd: root, encoding: "utf8" },
  );
  expect(run.status, run.stderr).toBe(0);
  return run.stdout.split("\n").filter((f) => f !== "");
}

// A host name: a dotted name that ends in a common top-level domain. The g flag
// is for String.prototype.match, so never use it with test().
const domain =
  /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|io|dev|app|ca|co|me|xyz|cloud|site)\b/gi;

// Every KEY= line of deploy/.env.example. COMPOSE_FILE is commented out there,
// so it is not one of them.
const envKeys = [
  ...read("deploy/.env.example").matchAll(/^([A-Z0-9_]+)=/gm),
].map((m) => m[1]);

// `docker compose config` only reads files, so it needs no daemon.
const composeAvailable =
  spawnSync("docker", ["compose", "version"], { stdio: "ignore" }).status === 0;

interface Port {
  target: number;
  published?: string;
  host_ip?: string;
  protocol: string;
}
interface Volume {
  type?: string;
  target: string;
  source?: string;
  read_only?: boolean;
}
interface Service {
  ports?: Port[];
  volumes?: Volume[];
  networks?: Record<
    string,
    { aliases?: string[]; gw_priority?: number } | null
  >;
  environment?: Record<string, string>;
  profiles?: string[];
  depends_on?: Record<string, { condition: string }>;
  image?: string;
  restart?: string;
  read_only?: boolean;
  cap_drop?: string[];
  security_opt?: string[];
  pids_limit?: number;
  cpus?: number;
  mem_limit?: string;
  memswap_limit?: string;
  logging?: { driver?: string; options?: Record<string, string> };
  build?: {
    context: string;
    dockerfile: string;
    args?: Record<string, string>;
  };
}
interface Rendered {
  services: { api: Service; caddy: Service; web: Service; gpt2: Service };
  networks?: Record<
    string,
    {
      name?: string;
      external?: boolean;
      internal?: boolean;
      driver_opts?: Record<string, string>;
    }
  >;
}

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "deploy-test-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const required = {
  API_SITE: ":80",
  HTTP_PORT: "18999",
  PUBLIC_MEDIA_BASE_URL: "http://127.0.0.1:18999/media/files",
  CORS_ORIGINS: "http://localhost:3000",
};

// Only PATH and HOME: Compose lets shell variables override --env-file, so a
// developer's own API_SITE must not leak into these tests. With no files and a
// `cwd`, Compose picks its files itself, as it does on the VPS.
function compose(envFile: string, files: string[], cwd?: string) {
  return spawnSync(
    "docker",
    [
      "compose",
      "-p",
      "beself-12-config",
      "--env-file",
      envFile,
      ...files.flatMap((f) => ["-f", f]),
      "config",
      "--format",
      "json",
    ],
    {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    },
  );
}

function render(
  env: Record<string, string> = {},
  files: string[] = [base],
  cwd?: string,
): Rendered {
  const envFile = join(tempDir(), "env");
  writeFileSync(
    envFile,
    Object.entries({ ...required, ...env })
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n",
  );
  const run = compose(envFile, files, cwd);
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout) as Rendered;
}

const volumeAt = (service: Service, target: string) =>
  (service.volumes ?? []).filter((v) => v.target === target);

describe.skipIf(!composeAvailable)("Compose files", () => {
  it.each([
    ["the base file", [base]],
    ["the base file and the local override", [base, local]],
  ])("never publish the API port: %s", (_name, files) => {
    expect(
      render({ MEDIA_HOST_DIR: tempDir() }, files).services.api.ports,
    ).toBeUndefined();
  });

  it("publish Caddy on one loopback port locally", () => {
    const { ports } = render({ MEDIA_HOST_DIR: tempDir() }, [base, local])
      .services.caddy;
    expect(ports).toHaveLength(1);
    expect(ports?.[0]).toMatchObject({
      host_ip: "127.0.0.1",
      published: "18999",
      target: 80,
    });
  });

  it("publish 80 and 443 on the base file alone", () => {
    const ports = render().services.caddy.ports ?? [];
    expect(ports.map((p) => `${p.target}/${p.protocol}`).sort()).toEqual([
      "443/tcp",
      "443/udp",
      "80/tcp",
    ]);
  });

  it("stop on a missing required value", () => {
    // Copied as committed: every required key is empty.
    const envFile = join(tempDir(), "env");
    writeFileSync(envFile, read("deploy/.env.example"));
    const run = compose(envFile, [base]);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/API_SITE|PUBLIC_MEDIA_BASE_URL/);
  });

  it.each(["API_SITE", "PUBLIC_MEDIA_BASE_URL", "CORS_ORIGINS"])(
    "stop without %s",
    (key) => {
      const env: Record<string, string> = { ...required };
      delete env[key];
      const envFile = join(tempDir(), "env");
      writeFileSync(
        envFile,
        Object.entries(env)
          .map(([k, v]) => `${k}=${v}`)
          .join("\n") + "\n",
      );
      const run = compose(envFile, [base]);
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain(key);
    },
  );

  it("give keys to the API only", () => {
    const { api, caddy } = render({
      RESEND_API_KEY: "key-marker-test",
    }).services;
    expect(api.environment?.RESEND_API_KEY).toBe("key-marker-test");
    expect(JSON.stringify(caddy)).not.toContain("key-marker-test");
    expect(Object.keys(caddy.environment ?? {})).toEqual(["API_SITE"]);
    expect(Object.keys(api.environment ?? {}).sort()).toEqual([
      "ADMIN_TOKEN",
      "CONTACT_FROM",
      "CONTACT_TO",
      "CORS_ORIGINS",
      "DMOJ_USER",
      "GITHUB_USER",
      "PUBLIC_MEDIA_BASE_URL",
      "RESEND_API_KEY",
    ]);
  });

  it("let Caddy read media read-only", () => {
    const { caddy } = render().services;
    expect(volumeAt(caddy, "/media")).toHaveLength(1);
    expect(volumeAt(caddy, "/media")[0].read_only).toBe(true);
  });

  it("bind the media folder next to the compose file by default", () => {
    const { api, caddy } = render().services;
    for (const service of [api, caddy]) {
      expect(volumeAt(service, "/media")).toHaveLength(1);
      expect(volumeAt(service, "/media")[0]).toMatchObject({
        type: "bind",
        source: join(root, "deploy/media"),
      });
    }
    expect(volumeAt(caddy, "/media")[0].read_only).toBe(true);
    expect(volumeAt(api, "/media")[0].read_only).not.toBe(true);
  });

  it("MEDIA_HOST_DIR moves both mounts", () => {
    const media = tempDir();
    const { api, caddy } = render({ MEDIA_HOST_DIR: media }).services;
    for (const service of [api, caddy]) {
      expect(volumeAt(service, "/media")).toHaveLength(1);
      expect(volumeAt(service, "/media")[0].source).toBe(media);
    }
  });

  it("mount the chosen media folder once, locally", () => {
    const media = tempDir();
    const { api, caddy } = render({ MEDIA_HOST_DIR: media }, [
      base,
      local,
    ]).services;
    for (const service of [api, caddy]) {
      expect(volumeAt(service, "/media")).toHaveLength(1);
      expect(volumeAt(service, "/media")[0].source).toBe(media);
    }
  });

  it("the existing-Caddy overlay starts no Caddy", () => {
    const { services } = render({ EDGE_NETWORK: "beself-test-edge" }, [
      base,
      edge,
    ]);
    expect(Object.keys(services)).toEqual(["api"]);
  });

  it("the API joins that Caddy's network as beselfos-api and publishes nothing", () => {
    const { services, networks } = render(
      { EDGE_NETWORK: "beself-test-edge" },
      [base, edge],
    );
    const { api } = services;
    expect(Object.keys(api.networks ?? {}).sort()).toEqual(["default", "edge"]);
    expect(api.networks?.edge?.aliases).toEqual(["beselfos-api"]);
    expect(api.ports).toBeUndefined();
    expect(networks?.edge).toMatchObject({
      name: "beself-test-edge",
      external: true,
    });
  });

  it("the overlay needs EDGE_NETWORK", () => {
    const envFile = join(tempDir(), "env");
    writeFileSync(
      envFile,
      Object.entries(required)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n") + "\n",
    );
    const run = compose(envFile, [base, edge]);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("EDGE_NETWORK");
  });

  it("build the API from the repo root, locally", () => {
    const { api } = render({ MEDIA_HOST_DIR: tempDir() }, [
      base,
      local,
    ]).services;
    expect(api.build).toEqual({
      context: root,
      dockerfile: "apps/api/Dockerfile",
    });
  });

  // Topology (b): the site on this host too.
  const siteEnv = { WEB_SITE: "http://web.localhost" };

  it("the topology is selected by env", () => {
    // From deploy/ with no -f, as on the VPS, where Compose reads COMPOSE_FILE
    // from /srv/beselfos/.env itself.
    const cwd = join(root, "deploy");
    const names = (r: Rendered) => Object.keys(r.services).sort();
    const on = render(
      {
        ...siteEnv,
        COMPOSE_FILE: "docker-compose.yml:docker-compose.web.yml",
      },
      [],
      cwd,
    );
    expect(names(on)).toEqual(["api", "caddy", "web"]);
    // The same values without that line: (a), where the site is on Pages.
    expect(names(render(siteEnv, [], cwd))).toEqual(["api", "caddy"]);
  });

  it("(b) gives Caddy the site and nothing else", () => {
    const { caddy, web: site } = render(
      {
        ...siteEnv,
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:18999",
        MEDIA_HOST_DIR: tempDir(),
        RESEND_API_KEY: "resend-marker-139",
      },
      [base, web, local],
    ).services;
    expect(Object.keys(caddy.environment ?? {}).sort()).toEqual([
      "API_SITE",
      "WEB_SITE",
    ]);
    expect(volumeAt(caddy, "/etc/caddy/sites/web.caddy")).toHaveLength(1);
    expect(volumeAt(caddy, "/etc/caddy/sites/web.caddy")[0]).toMatchObject({
      read_only: true,
      source: join(root, "deploy/web/site.caddy"),
    });
    expect(caddy.depends_on?.web?.condition).toBe("service_healthy");
    // The API's secrets reach neither Caddy nor the site.
    expect(JSON.stringify(caddy)).not.toContain("resend-marker-139");
    expect(JSON.stringify(site)).not.toContain("resend-marker-139");
    // The API origin is baked in at build time, so the site runs with none.
    expect(site.environment).toBeUndefined();
    expect(site.ports).toBeUndefined();
    expect(site.mem_limit).toBe(String(128 * 1024 * 1024));
    expect(site.build?.args?.NEXT_PUBLIC_API_URL).toBe(
      "http://127.0.0.1:18999",
    );
  });

  it("(b) needs WEB_SITE", () => {
    const envFile = join(tempDir(), "env");
    writeFileSync(
      envFile,
      Object.entries(required)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n") + "\n",
    );
    const run = compose(envFile, [base, web]);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("WEB_SITE");
  });

  it("the host's Caddy with (b) gets the API and the site, and publishes nothing", () => {
    const { services } = render(
      { ...siteEnv, EDGE_NETWORK: "beself-test-edge" },
      [base, web, edge],
    );
    expect(Object.keys(services).sort()).toEqual(["api", "web"]);
    expect(services.web.networks?.edge?.aliases).toEqual(["beselfos-web"]);
    expect(services.api.ports).toBeUndefined();
    expect(services.web.ports).toBeUndefined();
  });
});

describe.skipIf(!composeAvailable)("Compose files with GPT-2", () => {
  const env = { WEB_SITE: "http://web.localhost" };
  const keys = (of?: Record<string, unknown>) => Object.keys(of ?? {}).sort();

  it.each([
    ["on the VPS", [base, web]],
    ["locally", [base, web, local]],
  ])("start no GPT-2 without its file: %s", (_name, files) => {
    const { services, networks } = render(env, files);
    expect(keys(services)).toEqual(["api", "caddy", "web"]);
    expect(keys(networks)).toEqual(["default"]);
  });

  it.each([
    ["on the VPS", [base, web, gpt2]],
    ["locally", [base, web, local, gpt2]],
  ])("shut GPT-2 in, beside the site: %s", (_name, files) => {
    const { services, networks } = render(env, files);
    const service = services.gpt2;
    expect(service.ports).toBeUndefined();
    expect(keys(service.networks)).toEqual(["gpt2"]);
    expect(service.networks?.gpt2?.aliases).toEqual(["beselfos-gpt2"]);
    expect(networks?.gpt2?.internal).toBe(true);
    // Without this the host has an address there, and its SSH port answers.
    expect(networks?.gpt2?.driver_opts).toEqual({
      "com.docker.network.bridge.gateway_mode_ipv4": "isolated",
    });
    // The site asks this network first for the name beselfos-gpt2.
    expect(services.web.networks?.gpt2?.gw_priority).toBe(1);
    // The site keeps the network our Caddy finds it on, and waits for nothing.
    expect(keys(services.web.networks)).toEqual(["default", "gpt2"]);
    expect(services.web.depends_on).toBeUndefined();
    expect(keys(services.api.networks)).toEqual(["default"]);
    expect(keys(services.caddy.networks)).toEqual(["default"]);
    expect(service.depends_on).toBeUndefined();
    expect(service).toMatchObject({
      restart: "unless-stopped",
      read_only: true,
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
      pids_limit: 64,
      cpus: 1.5,
      mem_limit: String(900 * 1024 * 1024),
      memswap_limit: String(900 * 1024 * 1024),
    });
    expect(service.environment).toEqual({
      ADDRESS_HEADER: "CF-Connecting-IP",
    });
    expect(service.logging).toEqual({
      driver: "json-file",
      options: { "max-size": "10m", "max-file": "3" },
    });
    expect(service.volumes).toHaveLength(1);
    expect(volumeAt(service, "/weights")[0]).toMatchObject({
      type: "bind",
      source: join(root, "deploy/weights"),
      read_only: true,
    });
  });

  it("keep GPT-2 off the host Caddy's network", () => {
    const { services } = render({ ...env, EDGE_NETWORK: "beself-test-edge" }, [
      base,
      web,
      edge,
      gpt2,
    ]);
    expect(keys(services)).toEqual(["api", "gpt2", "web"]);
    expect(keys(services.web.networks)).toEqual(["default", "edge", "gpt2"]);
    expect(keys(services.gpt2.networks)).toEqual(["gpt2"]);
  });

  it("take GPT-2's image and weights folder from env", () => {
    const folder = tempDir();
    const service = render(
      { ...env, GPT2_IMAGE: "beselfos-gpt2:abc", GPT2_WEIGHTS_DIR: folder },
      [base, web, local, gpt2],
    ).services.gpt2;
    expect(service.image).toBe("beselfos-gpt2:abc");
    expect(volumeAt(service, "/weights")[0]?.source).toBe(folder);
    expect(service.build).toEqual({
      context: root,
      dockerfile: "apps/gpt2/Dockerfile",
    });
  });
});

describe("the Caddyfile", () => {
  const caddyfile = read("deploy/Caddyfile");

  it("does not compress, so Range answers stay byte-exact", () => {
    expect(caddyfile).not.toMatch(/^\s*encode\b/m);
  });

  it("hides dotfiles and takes its site from env", () => {
    expect(caddyfile).toMatch(/hide \.\*/);
    expect(caddyfile).toContain("{$API_SITE}");
  });
});

describe("the edge site block", () => {
  const block = read("deploy/edge/api.caddy");

  it("serves media like deploy/Caddyfile and proxies the rest", () => {
    for (const text of [
      "{$BESELFOS_API_SITE}",
      "root * /srv/beselfos/media",
      "hide .*",
      "Cross-Origin-Resource-Policy cross-origin",
      "reverse_proxy beselfos-api:8080",
    ]) {
      expect(block, text).toContain(text);
    }
  });

  it("does not compress, so Range answers stay byte-exact", () => {
    expect(block).not.toMatch(/^\s*encode\b/m);
  });
});

// `caddy adapt` reads a file and exits, so it needs no port. The image is on
// the developer's machine and not in CI, where this is skipped.
const caddyImage =
  spawnSync("docker", ["image", "inspect", "caddy:2-alpine"], {
    stdio: "ignore",
  }).status === 0;

/**
 * `caddy adapt` on the file mounted first, in a throwaway container. It does
 * not block, so the containers of concurrent tests start together.
 */
function caddyAdapt(env: string[], mounts: [string, string][]) {
  const args = [
    "run",
    "--rm",
    "--network",
    "none",
    ...env.flatMap((pair) => ["-e", pair]),
    ...mounts.flatMap(([file, at]) => ["-v", `${join(root, file)}:${at}:ro`]),
    "caddy:2-alpine",
    "caddy",
    "adapt",
    "--config",
    "/etc/caddy/Caddyfile",
    "--adapter",
    "caddyfile",
  ];
  return new Promise<{ status: unknown; stdout: string; stderr: string }>(
    (done) =>
      execFile("docker", args, (error, stdout, stderr) =>
        done({ status: error ? error.code : 0, stdout, stderr }),
      ),
  );
}

// Concurrent, so these tests must not use tempDir(): the file's afterEach
// would remove another test's folder.
describe.skipIf(!caddyImage)("Caddy accepts", { concurrent: true }, () => {
  // Each row is a file and the KEY=value pairs its placeholders need.
  it.each<[string, string[]]>([
    ["deploy/Caddyfile", ["API_SITE=:80"]],
    ["deploy/edge/api.caddy", ["BESELFOS_API_SITE=:80"]],
    ["deploy/web/Caddyfile", ["API_ORIGIN=http://127.0.0.1:18999"]],
    ["deploy/web/site.caddy", ["WEB_SITE=:80"]],
    ["deploy/edge/web.caddy", ["BESELFOS_WEB_SITE=:80"]],
  ])(
    "%s",
    async (file, env) => {
      const run = await caddyAdapt(env, [[file, "/etc/caddy/Caddyfile"]]);
      expect(run.status, run.stderr).toBe(0);
    },
    30_000,
  );

  it("deploy/Caddyfile with the site block imported", async () => {
    // The mount Compose adds in topology (b), where the import finds it.
    const run = await caddyAdapt(
      ["API_SITE=:80", "WEB_SITE=http://web.localhost"],
      [
        ["deploy/Caddyfile", "/etc/caddy/Caddyfile"],
        ["deploy/web/site.caddy", "/etc/caddy/sites/web.caddy"],
      ],
    );
    expect(run.status, run.stderr).toBe(0);
    // Both blocks are in the result, and the import found its file.
    expect(run.stdout).toContain("api:8080");
    expect(run.stdout).toContain("web:8080");
    expect(run.stderr).not.toContain("No files matching");
  }, 30_000);
});

describe("shell scripts", () => {
  const scripts = [...listed("deploy"), ...listed("scripts/media")].filter(
    (f) => f.endsWith(".sh") && existsSync(join(root, f)),
  );

  it("are all found", () => {
    expect(scripts).toEqual(
      expect.arrayContaining([
        "deploy/bootstrap-check.sh",
        "deploy/smoke-web.sh",
        "deploy/smoke.sh",
        "deploy/vps-bootstrap.sh",
        "scripts/media/convert.sh",
        "scripts/media/sync.sh",
      ]),
    );
  });

  it.each(scripts)("%s parses", (file) => {
    const run = spawnSync("bash", ["-n", join(root, file)], {
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(0);
  });

  // The binary where there is one (CI's runner has it); else the image, which
  // sees the repo read-only and has no network; else the check is skipped.
  const image = "koalaman/shellcheck:stable";
  const runner = ((): { cmd: string; args: string[] } | null => {
    const has = (cmd: string, args: string[]) =>
      spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
    if (has("shellcheck", ["--version"])) {
      return { cmd: "shellcheck", args: scripts };
    }
    if (has("docker", ["image", "inspect", image])) {
      return {
        cmd: "docker",
        args: [
          "run",
          "--rm",
          "--network",
          "none",
          "-v",
          `${root}:/mnt:ro`,
          "-w",
          "/mnt",
          image,
          ...scripts,
        ],
      };
    }
    return null;
  })();

  it.skipIf(runner === null)(
    "pass shellcheck",
    () => {
      const run = spawnSync(runner!.cmd, runner!.args, {
        cwd: root,
        encoding: "utf8",
      });
      expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
    },
    30_000,
  );
});

// The two Node images, each with what its allowlist lets in beside the
// manifests.
describe.each([
  {
    workspace: "api",
    copied: [
      "!apps/api/src",
      "!apps/api/tsconfig.build.json",
      "!apps/api/tsconfig.json",
      "!packages/content/src/schema.ts",
    ],
  },
  {
    workspace: "gpt2",
    copied: [
      "!apps/api/src/middleware/errors.ts",
      "!apps/gpt2/cpp",
      "!apps/gpt2/src",
      "!apps/gpt2/tokenizer",
      "!apps/gpt2/tsconfig.build.json",
      "!apps/gpt2/tsconfig.json",
      "!packages/content/src/gpt2.ts",
    ],
  },
])("the $workspace image", ({ workspace, copied }) => {
  // Continued lines joined, comments and blanks dropped.
  const lines = read(`apps/${workspace}/Dockerfile`)
    .replace(/\\\n/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  const froms = lines.flatMap((l, i) => (l.startsWith("FROM ") ? [i] : []));
  const last = lines.slice(froms[froms.length - 1]);

  it("is multi-stage, runs as non-root, and reports healthy through HEALTHCHECK", () => {
    expect(froms.length).toBeGreaterThanOrEqual(2);
    expect(last.some((l) => /^ENV .*NODE_ENV=production/.test(l))).toBe(true);
    expect(last).toContain("USER node");
    expect(last.some((l) => l.startsWith("HEALTHCHECK "))).toBe(true);
  });

  it("installs no dev dependencies in the last stage", () => {
    const installs = last.filter((l) => l.includes("npm ci"));
    expect(installs.length).toBeGreaterThan(0);
    for (const install of installs) expect(install).toContain("--omit=dev");
  });

  // npm marks a package as dev for the whole repo, not per workspace. So when
  // the site lists one under `dependencies`, --omit=dev no longer drops it here,
  // even if this workspace only reaches it through its devDependencies. The lockfile
  // says which packages those are.
  it("removes every package it installs only because the site needs it", () => {
    interface Locked {
      dev?: boolean;
      link?: boolean;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    }
    const { packages } = JSON.parse(read("package-lock.json")) as {
      packages: Record<string, Locked>;
    };
    // Where Node would find `name` from the package at `from`.
    const find = (from: string, name: string): string | undefined => {
      for (let at = from; ; at = at.slice(0, at.lastIndexOf("/"))) {
        const path = `${at}/node_modules/${name}`;
        if (path in packages) return path;
        if (!at.includes("/")) break;
      }
      const top = `node_modules/${name}`;
      return top in packages ? top : undefined;
    };
    const reach = (roots: Record<string, string>): Set<string> => {
      const seen = new Set<string>();
      const walk = (from: string, names: Record<string, string>) => {
        for (const name of Object.keys(names)) {
          const path = find(from, name);
          if (!path || seen.has(path) || packages[path].link) continue;
          seen.add(path);
          walk(path, {
            ...packages[path].dependencies,
            ...packages[path].optionalDependencies,
            ...packages[path].peerDependencies,
          });
        }
      };
      walk(`apps/${workspace}`, roots);
      return seen;
    };
    const own = packages[`apps/${workspace}`];
    const needed = reach(own.dependencies!);
    const extra = [
      ...reach({ ...own.dependencies, ...own.devDependencies }),
    ].filter((path) => !needed.has(path) && !packages[path].dev);

    const removed = last
      .flatMap((l) => l.split("&&"))
      .filter((c) => c.includes("rm -rf "))
      .flatMap((c) => c.split(/\s+/))
      .filter((w) => w.startsWith("node_modules/"));
    // As the shell reads them: `*` stays within one name.
    const covers = (word: string, path: string) =>
      new RegExp(
        `^${word.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}(/|$)`,
      ).test(path);
    const gone = (path: string) => removed.some((w) => covers(w, path));

    expect(extra).toContain("node_modules/typescript");
    expect(extra.filter((path) => !gone(path))).toEqual([]);
    expect([...needed].filter(gone)).toEqual([]);
  });

  it("installs only its own workspace", () => {
    for (const l of lines.filter((l) => l.includes("npm ci"))) {
      expect(l).toContain(`--workspace ${workspace}`);
    }
  });

  it("copies only an allowlist out of the repo root", () => {
    const ignore = read(`apps/${workspace}/Dockerfile.dockerignore`)
      .split("\n")
      .filter((l) => l.trim() !== "" && !l.startsWith("#"));
    expect(ignore[0]).toBe("*");
    expect(ignore.slice(1).sort()).toEqual(
      [
        "!apps/api/package.json",
        "!apps/bench/package.json",
        "!apps/gpt2/package.json",
        "!apps/web/package.json",
        "!package-lock.json",
        "!package.json",
        "!packages/content/package.json",
        ...copied,
      ].sort(),
    );
  });
});

describe("GPT-2's image", () => {
  const dockerfile = read("apps/gpt2/Dockerfile")
    .replace(/\\\n/g, " ")
    .split("\n")
    .filter((l) => !l.startsWith("#"))
    .join("\n");
  const last = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));

  it("builds the program for any server, not for the machine that builds", () => {
    expect(dockerfile).toMatch(
      /^RUN sh \/cpp\/build\.sh \S+ -march=x86-64-v3$/m,
    );
    expect(dockerfile).not.toContain("native");
  });

  it("holds no compiler and no weights", () => {
    expect(last).toContain("apk add --no-cache libstdc++");
    expect(last).not.toContain("g++");
    expect(last).not.toMatch(/^COPY .*(weights|\.bin)/m);
  });
});

// The checks run on a host that other projects share. They start containers
// only under their own Compose project, and every one-off container has no
// network and no ports, so none of them can reach or disturb anything else.
describe("the local checks stay inside their own project", () => {
  const scripts = [
    "deploy/smoke.sh",
    "deploy/smoke-web.sh",
    "deploy/bootstrap-check.sh",
  ];
  const code = (file: string) =>
    read(file)
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"));

  it.each(scripts)(
    "%s: every docker run has no network and no ports",
    (file) => {
      const runs = code(file).filter((l) => l.includes("docker run"));
      expect(runs.length).toBeGreaterThan(0);
      for (const line of runs) {
        expect(line).toContain("--rm");
        expect(line).toContain("--network none");
        expect(line).not.toMatch(/ -p |--publish/);
      }
    },
  );

  it.each(scripts)(
    "%s: removes and prunes nothing it did not start",
    (file) => {
      const text = read(file);
      expect(text).not.toMatch(/\bprune\b|--rmi\b/);
      expect(text).not.toMatch(/\bdocker\s+(stop|kill|rm|rmi|restart)\b/);
      expect(text).not.toMatch(
        /\bdocker\s+network\s+(create|rm|connect|disconnect)\b/,
      );
      // The edge overlay needs the host's real network: config only, in tests.
      expect(text).not.toContain("docker-compose.edge.yml");
    },
  );

  it.each(["deploy/smoke.sh", "deploy/smoke-web.sh"])(
    "%s: Compose runs only under the project's own name, with the local override",
    (file) => {
      const runs = code(file).filter((l) => l.includes("docker compose"));
      expect(runs).toHaveLength(1);
      expect(runs[0]).toContain('docker compose -p "$project"');
      expect(read(file)).toContain("docker-compose.local.yml");
    },
  );

  // Compose lets a shell variable override --env-file, so a check clears the
  // names its stack reads before it writes its own env file.
  const cleared = (file: string): string[] => {
    const unset = code(file)
      .join("\n")
      .replace(/\\\n/g, " ")
      .match(/^unset (.*)$/m);
    expect(unset, `${file} has an unset line`).not.toBeNull();
    return unset![1].split(/\s+/);
  };
  const exampleKeys = [
    ...read("deploy/.env.example").matchAll(/^([A-Z0-9_]+)=/gm),
  ].map((m) => m[1]);

  it("GPT-2's keys are among the keys of .env.example", () => {
    expect(exampleKeys).toEqual(
      expect.arrayContaining(["GPT2_IMAGE", "GPT2_WEIGHTS_DIR"]),
    );
  });

  it("deploy/smoke-web.sh clears every key of .env.example and the Compose variables", () => {
    const unset = cleared("deploy/smoke-web.sh");
    for (const name of [
      ...exampleKeys,
      "COMPOSE_FILE",
      "COMPOSE_PROFILES",
      "COMPOSE_PROJECT_NAME",
    ]) {
      expect(unset, name).toContain(name);
    }
  });

  it("deploy/smoke.sh clears what the API stack reads, and the Compose variables", () => {
    const unset = cleared("deploy/smoke.sh");
    // It runs (a): no site, no host Caddy, and no rsync target.
    const own = exampleKeys.filter(
      (k) =>
        !["WEB_SITE", "WEB_IMAGE", "NEXT_PUBLIC_API_URL"].includes(k) &&
        !["EDGE_NETWORK", "MEDIA_SYNC_TARGET"].includes(k),
    );
    for (const name of [...own, "COMPOSE_FILE", "COMPOSE_PROFILES"]) {
      expect(unset, name).toContain(name);
    }
  });

  it.each(["deploy/smoke.sh", "deploy/smoke-web.sh"])(
    "%s: refuses a port below 1024 before it does anything",
    (file) => {
      for (const port of ["80", "443", "1023", "70000", "abc"]) {
        const run = spawnSync("bash", [join(root, file)], {
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            SMOKE_PORT: port,
          },
        });
        expect(run.status, port).toBe(1);
        expect(run.stderr, port).toContain("SMOKE_PORT");
      }
    },
  );

  it("smoke-web.sh is executable", () => {
    expect(statSync(join(root, "deploy/smoke-web.sh")).mode & 0o111).not.toBe(
      0,
    );
  });
});

describe("the site image", () => {
  // Continued lines joined, comments and blanks dropped.
  const lines = read("deploy/web/Dockerfile")
    .replace(/\\\n/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  const froms = lines.flatMap((l, i) => (l.startsWith("FROM ") ? [i] : []));
  const build = lines.slice(froms[0], froms[1]);
  const last = lines.slice(froms[froms.length - 1]);

  it("serves the export from caddy:2-alpine, as a user that is not root", () => {
    expect(froms).toHaveLength(2);
    expect(last[0]).toBe("FROM caddy:2-alpine");
    const users = last.filter((l) => l.startsWith("USER "));
    expect(users).toHaveLength(1);
    expect(users[0]).not.toMatch(/^USER (root|0)\b/);
    expect(last.some((l) => l.startsWith("HEALTHCHECK "))).toBe(true);
    expect(last).toContain("EXPOSE 8080");
    expect(last.some((l) => l.startsWith("ENV API_ORIGIN="))).toBe(true);
    // Only Caddy and the export: no Node in the image that is run.
    expect(last.join("\n")).not.toContain("npm");
  });

  it("installs only the web workspace, and takes the API origin after the install", () => {
    const install = build.findIndex((l) => l.includes("npm ci"));
    expect(install).toBeGreaterThan(-1);
    expect(build[install]).toContain("npm ci --workspace web");
    const arg = build.findIndex((l) => l.startsWith("ARG NEXT_PUBLIC_API_URL"));
    // Above the install, every change of origin would run the install again.
    expect(arg).toBeGreaterThan(install);
  });

  it("has what its build needs under dependencies", () => {
    // The image installs with --omit=dev. Without one of these, `next build`
    // downloads an unpinned copy, or fails.
    const { dependencies, devDependencies } = JSON.parse(
      read("apps/web/package.json"),
    ) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    for (const name of [
      "@tailwindcss/oxide",
      "@tailwindcss/turbopack",
      "tailwindcss",
      "typescript",
      "@types/node",
      "@types/react",
      "@types/react-dom",
    ]) {
      expect(Object.keys(dependencies), name).toContain(name);
      expect(Object.keys(devDependencies), name).not.toContain(name);
    }
  });

  // Under `dependencies`, npm would clear a package's "dev" mark for the whole
  // repo, and both images could grow.
  it("keeps the benchmark's packages out of both images", () => {
    const bench = JSON.parse(read("apps/bench/package.json")) as object;
    expect(bench).not.toHaveProperty("dependencies");
  });

  it("installs no dev dependencies", () => {
    const install = build.find((l) => l.includes("npm ci"));
    expect(install).toContain("--omit=dev");
  });

  it("builds with a locked compiler cache of its own for each API origin", () => {
    const at = build.findIndex((l) => l.includes("next build"));
    const run = build[at];
    expect(run).toMatch(/^RUN --mount=type=cache,\S+ /);
    const mount = run.split(/\s+/)[1].split(",");
    expect(mount).toContain("id=beselfos-next-${NEXT_PUBLIC_API_URL}");
    expect(mount).toContain("target=/app/apps/web/.next/cache");
    expect(mount).toContain("sharing=locked");
    // An argument that is not declared yet expands to nothing in the id.
    const arg = build.findIndex((l) => l.startsWith("ARG NEXT_PUBLIC_API_URL"));
    expect(arg).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(arg);
    expect(
      build.findIndex((l) => l.startsWith("ARG CLEAR_NEXT_CACHE")),
    ).toBeGreaterThan(-1);
    // Without any of these a build still passes, so nobody would notice: the
    // cache is emptied on request and by a changed lockfile, which is then
    // remembered, and answers to `fetch` are never kept.
    for (const text of [
      '[ -z "$CLEAR_NEXT_CACHE" ]',
      "cmp -s /app/package-lock.json .next/cache/package-lock.json",
      "rm -rf .next/cache/*",
      "cp /app/package-lock.json .next/cache/",
      "rm -rf .next/cache/fetch-cache",
    ]) {
      expect(run, text).toContain(text);
    }
    expect(run.indexOf("precompress.mts out")).toBeGreaterThan(
      run.indexOf("next build"),
    );
  });

  // The image calls `next build` itself. A step added to this script would not
  // reach the image, so it has to be added in the Dockerfile too.
  it("runs what the web workspace's build script runs", () => {
    const { scripts } = JSON.parse(read("apps/web/package.json")) as {
      scripts: Record<string, string>;
    };
    expect(scripts.build).toBe("next build");
  });

  it.each([
    [undefined, false],
    ["0", false],
    ["true", false],
    ["1", true],
  ])("checks types unless SKIP_TYPECHECK is 1: %s", async (value, skips) => {
    vi.stubEnv("SKIP_TYPECHECK", value);
    vi.resetModules();
    try {
      const { default: config } = (await import(
        /* @vite-ignore */ join(root, "apps/web/next.config.ts")
      )) as {
        default: (phase: string) => {
          typescript?: { ignoreBuildErrors?: boolean };
        };
      };
      expect(config("phase-production-build").typescript).toEqual({
        ignoreBuildErrors: skips,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is the only place that turns the type check off", () => {
    const run = spawnSync(
      "git",
      [
        "grep",
        "--untracked",
        "-lE",
        "SKIP_TYPECHECK[[:space:]]*[=:][[:space:]]*[\"']?1",
        "--",
        ".",
        ":!docs",
        ":!apps/api/test/deploy.test.ts",
      ],
      { cwd: root, encoding: "utf8" },
    );
    expect(run.stdout.trim().split("\n")).toEqual(["deploy/web/Dockerfile"]);
  });

  it("copies only an allowlist out of the repo root", () => {
    const ignore = read("deploy/web/Dockerfile.dockerignore")
      .split("\n")
      .filter((l) => l.trim() !== "" && !l.startsWith("#"));
    expect(ignore).toEqual([
      "*",
      "!package.json",
      "!package-lock.json",
      "!apps/api/package.json",
      "!apps/bench/package.json",
      "!apps/gpt2/package.json",
      "!apps/web/package.json",
      "!apps/web/next.config.ts",
      "!apps/web/tsconfig.json",
      "!apps/web/src",
      "!apps/web/public",
      "!packages/content/package.json",
      "!packages/content/src",
      "!deploy/web/Caddyfile",
      "!deploy/web/precompress.mts",
      "apps/web/src/**/*.test.*",
      "packages/content/src/**/*.test.*",
    ]);
    // Never the whole of a folder that holds private or unneeded files.
    for (const line of ignore) {
      expect(line).not.toMatch(/^!(\.|docs|apps\/web$|media-src)/);
    }
  });
});

describe("the site's headers", () => {
  // Comment lines hold words like 'unsafe-eval' on purpose.
  const caddyfile = read("deploy/web/Caddyfile")
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");

  it("sets seven security headers on every response", () => {
    for (const name of [
      "Content-Security-Policy",
      "Strict-Transport-Security",
      "X-Content-Type-Options",
      "X-Frame-Options",
      "Referrer-Policy",
      "Permissions-Policy",
      "Cross-Origin-Opener-Policy",
    ]) {
      expect(caddyfile, name).toMatch(new RegExp(`^\\s+${name} "`, "m"));
    }
  });

  it("lets the page reach its own origin and the API origin, and nothing else", () => {
    for (const text of [
      "connect-src 'self' {$API_ORIGIN}",
      "media-src 'self' {$API_ORIGIN}",
      "img-src 'self' data: {$API_ORIGIN}",
      "frame-ancestors 'none'",
      "object-src 'none'",
    ]) {
      expect(caddyfile, text).toContain(text);
    }
    expect(caddyfile).not.toContain("unsafe-eval");
  });

  it("frames exactly the sites of the entries with embed", async () => {
    // A dynamic import: the content package's own imports have no file
    // extensions, so a static one fails this workspace's type check.
    const { content } = (await import(
      /* @vite-ignore */ join(root, "packages/content/src/index.ts")
    )) as {
      content: { entries: { embed?: unknown; links: { site?: string } }[] };
    };
    const origins = content.entries
      .filter((e) => e.embed)
      .map((e) => new URL(e.links.site!).origin);
    expect(origins.length).toBeGreaterThan(0);

    const directives = [...caddyfile.matchAll(/\bframe-src ([^;"]*)/g)];
    expect(directives).toHaveLength(1);
    expect(directives[0][1].trim().split(/\s+/).sort()).toEqual(
      [...new Set(origins)].sort(),
    );
  });

  it("changes no other rule for frames and workers", () => {
    expect(caddyfile).toContain('X-Frame-Options "DENY"');
    expect(caddyfile).toContain('Cross-Origin-Opener-Policy "same-origin"');
    for (const text of ["worker-src", "child-src", "blob:"]) {
      expect(caddyfile, text).not.toContain(text);
    }
  });

  it("sends the ready-made Brotli copies, and never lists them as files", () => {
    const [before, errors] = caddyfile.split("handle_errors 404");
    expect(before).toMatch(
      /file_server \{\s+hide \*\.br\s+precompressed br\s+\}/,
    );
    expect(before).toContain("encode zstd gzip");
    expect(errors).not.toMatch(/precompressed|hide/);
    expect(caddyfile.match(/precompressed/g)).toHaveLength(1);
  });

  // The file server announces the copy's length before it refuses a request,
  // and sends nothing. CI has no Caddy image, so the text is pinned here.
  it("announces no length for a body that a refusal leaves out", () => {
    expect(caddyfile).toMatch(
      /header \{\s+match status 412\s+-Content-Length\s+-Content-Encoding\s+\}/,
    );
    expect(caddyfile).toMatch(
      /handle_errors 405 \{\s+header -Content-Length\s+header -Content-Encoding\s+\}/,
    );
  });

  it("gives a missing file the whole 404 page, whatever Range it asks for", () => {
    expect(caddyfile).toMatch(
      /handle_errors 404 \{\s+request_header -Range\s+rewrite \* \/404\.html\s+file_server\s+\}/,
    );
  });

  it("passes /api/gpt2/ to the service, with the service's own Cache-Control", () => {
    expect(caddyfile).toMatch(
      /handle \/api\/gpt2\/\* \{\s+header >Cache-Control "no-store, no-transform"\s+reverse_proxy beselfos-gpt2:8080 \{\s+transport http \{\s+dial_timeout 2s\s/,
    );
    expect(caddyfile).toMatch(
      /handle_errors 502 503 504 \{\s+header Cache-Control "no-store, no-transform"\s+header Content-Type application\/json\s+respond `.*"code":"unavailable".*` 503\s+\}/,
    );
    // A service that hangs does not hold requests without an end.
    expect(caddyfile).toMatch(/^\t\t\t\tresponse_header_timeout 30s$/m);
    expect(caddyfile).toMatch(/^\t\t\tunhealthy_request_count 64$/m);
    // A kept connection stays with whoever had the service's name before it.
    expect(caddyfile).toMatch(/^\t\t\t\tkeepalive off$/m);
    // The proxy's own lines hold every header of a visitor.
    expect(caddyfile).toMatch(
      /log default \{\s+exclude http\.handlers\.reverse_proxy\s+\}/,
    );
    // The line replaces the service's, so both must say the same.
    expect(read("apps/gpt2/src/stream.ts")).toContain(
      '"Cache-Control": "no-store, no-transform"',
    );
  });

  // CI has no Caddy image and skips "the site's Caddy" below, so the text of
  // the rule is pinned here too.
  it("lets a cache keep a hashed name for good only when it was found", () => {
    // no-cache is the default, so an answer nobody thought of is not kept.
    expect(caddyfile).toMatch(/^\theader Cache-Control "no-cache"$/m);
    expect(caddyfile).toContain("@static path /_next/static/*");
    expect(caddyfile).toMatch(
      /header @static \{\s+match status 200 206 304\s+Cache-Control "public, max-age=31536000, immutable"\s+\}/,
    );
    expect(caddyfile.match(/immutable/g)).toHaveLength(1);
    // A 416 has its Cache-Control taken off by the server, so it is set late.
    expect(caddyfile).toMatch(
      /header \{\s+match status 416\s+Cache-Control "no-cache"\s+\}/,
    );
    const [, errors] = caddyfile.split("handle_errors 404");
    expect(errors).not.toContain("Cache-Control");
  });

  it("answers a missing page with 404.html, and caches only hashed names for good", () => {
    expect(caddyfile).toContain("handle_errors 404");
    expect(caddyfile).toContain("public, max-age=31536000, immutable");
    expect(caddyfile).toContain('"no-cache"');
  });
});

// Real answers from the site's Caddyfile: the status decides what a cache may
// keep, and only the server knows it. Not concurrent, so tempDir() is safe.
describe.skipIf(!caddyImage)("the site's Caddy", () => {
  const good = "public, max-age=31536000, immutable";
  const file = "/_next/static/a.js";
  // Request line, one more header, then the status and Cache-Control expected.
  const cases: [string, string, number, string][] = [
    [`GET ${file}`, "", 200, good],
    [`GET ${file}`, "Range: bytes=0-0", 206, good],
    [`GET ${file}`, "If-None-Match: *", 304, good],
    [`GET ${file}`, "Range: bytes=99-", 416, "no-cache"],
    [`GET ${file}`, 'If-Match: "other"', 412, "no-cache"],
    ["GET /_next/static/gone.js", "", 404, "no-cache"],
    ["GET /_next/static/gone.js", "Range: bytes=99-", 404, "no-cache"],
    ["GET /_next/static/gone.js", "Range: bytes=z", 404, "no-cache"],
    [`POST ${file}`, "", 405, "no-cache"],
    ["GET /_next/static/%00.js", "", 400, "no-cache"],
    ["GET /_next/static/folder", "", 308, "no-cache"],
    ["GET /404.html", "", 200, "no-cache"],
    ["GET /gone", "", 404, "no-cache"],
  ];

  it("lets a cache keep a hashed file for good, and no error", () => {
    const srv = tempDir();
    mkdirSync(join(srv, "_next/static/folder"), { recursive: true });
    writeFileSync(join(srv, file), "0123456789");
    // Only a folder with an index is redirected to.
    writeFileSync(join(srv, "_next/static/folder/index.html"), "folder");
    writeFileSync(join(srv, "404.html"), "gone");
    // Asked from inside the container: no published port and no network.
    const ask = `caddy start --config /etc/caddy/Caddyfile >/dev/null 2>&1
      while [ $# -gt 0 ]; do
        { printf '%s HTTP/1.1\\r\\nHost: site\\r\\nConnection: close\\r\\n' "$1"
          [ -z "$2" ] || printf '%s\\r\\n' "$2"
          printf '\\r\\n'; } | nc 127.0.0.1 8080
        echo
        shift 2
      done`;
    const run = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--network",
        "none",
        "-v",
        `${srv}:/srv:ro`,
        "-v",
        `${join(root, "deploy/web/Caddyfile")}:/etc/caddy/Caddyfile:ro`,
        "caddy:2-alpine",
        "sh",
        "-c",
        ask,
        "sh",
        ...cases.flatMap(([line, header]) => [line, header]),
      ],
      { encoding: "utf8" },
    );
    const answers = run.stdout.split(/^HTTP\/1\.1 /m).slice(1);
    expect(
      cases.map(([line, header], i) => [
        line,
        header,
        Number(answers[i]?.slice(0, 3)),
        /^cache-control: (.*?)\r?$/im.exec(answers[i] ?? "")?.[1],
      ]),
      run.stderr,
    ).toEqual(cases);
  }, 30_000);

  // One request a line, asked from inside the container, which has no network.
  // The sleep keeps the input open: Caddy drops a proxied request whose client
  // has closed its side.
  function askGpt2(caddyfile: string, requests: [string, string][]) {
    const dir = tempDir();
    writeFileSync(join(dir, "404.html"), "gone");
    writeFileSync(join(dir, "Caddyfile"), caddyfile);
    const ask = `caddy start --config /srv/Caddyfile --adapter caddyfile >/dev/null 2>&1
      while [ $# -gt 0 ]; do
        { printf '%s HTTP/1.1\\r\\nHost: site\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n' "$1"
          sleep 1; } | nc 127.0.0.1 8080
        echo
        shift
      done`;
    const run = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--network",
        "none",
        "-v",
        `${dir}:/srv:ro`,
        "caddy:2-alpine",
        "sh",
        "-c",
        ask,
        "sh",
        ...requests.map(([line]) => line),
      ],
      { encoding: "utf8" },
    );
    const answers = run.stdout.split(/^HTTP\/1\.1 /m).slice(1);
    return requests.map(([line], i) => {
      const [head = "", ...rest] = (answers[i] ?? "").split("\r\n\r\n");
      return {
        line,
        status: Number(head.slice(0, 3)),
        cache: [...head.matchAll(/^cache-control: (.*?)\r?$/gim)].map(
          (m) => m[1],
        ),
        body: rest.join("\r\n\r\n").trim(),
      };
    });
  }
  const oneLine = ["no-store, no-transform"];

  it("answers in the contract's words when GPT-2's service is not there", () => {
    const answers = askGpt2(read("deploy/web/Caddyfile"), [
      ["POST /api/gpt2/wake", ""],
      ["POST /api/gpt2/chat", ""],
    ]);
    for (const answer of answers) {
      expect(answer, answer.line).toMatchObject({
        status: 503,
        cache: oneLine,
      });
      expect(JSON.parse(answer.body), answer.line).toMatchObject({
        error: { code: "unavailable" },
      });
    }
  }, 30_000);

  it("passes GPT-2's answers on with one Cache-Control line", () => {
    const busy = '{"error":{"code":"busy","message":"GPT-2 is busy"}}';
    // A stand-in for the service: a second site in the same container.
    const caddyfile = `${read("deploy/web/Caddyfile").replace(
      "beselfos-gpt2:8080",
      "127.0.0.1:9000",
    )}
:9000 {
	handle /api/gpt2/chat {
		header Cache-Control "no-store, no-transform"
		respond \`${busy}\` 503
	}
	respond "{}"
}
`;
    const [chat, wake, other] = askGpt2(caddyfile, [
      ["POST /api/gpt2/chat", ""],
      ["POST /api/gpt2/wake", ""],
      ["GET /api/other", ""],
    ]);
    // The service's own refusal, not Caddy's "unavailable".
    expect(chat).toMatchObject({ status: 503, body: busy, cache: oneLine });
    // An answer with no line of its own gets the same one.
    expect(wake).toMatchObject({ status: 200, body: "{}", cache: oneLine });
    expect(other).toMatchObject({ status: 404, cache: ["no-cache"] });
  }, 30_000);

  // A proxy in front drops an answer that is shorter than it says, so each
  // body is measured against its announced length.
  it("sends as many bytes as it announces to a client that takes br", () => {
    const srv = tempDir();
    writeFileSync(join(srv, "a.js"), "0123456789");
    writeFileSync(join(srv, "a.js.br"), "0123");
    const old = "Thu, 01 Jan 1970 00:00:00 GMT";
    // Request line, one more header, status, encoding, body length.
    const refusals: [string, string, number, string | undefined, number][] = [
      ["GET /a.js", "", 200, "br", 4],
      ["POST /a.js", "", 405, undefined, 0],
      ["PUT /a.js", "", 405, undefined, 0],
      ["DELETE /a.js", "", 405, undefined, 0],
      ["OPTIONS /a.js", "", 405, undefined, 0],
      ["GET /a.js", 'If-Match: "other"', 412, undefined, 0],
      ["GET /a.js", `If-Unmodified-Since: ${old}`, 412, undefined, 0],
      ["GET /a.js", "Range: bytes=99-", 416, undefined, -1],
    ];
    const ask = `caddy start --config /etc/caddy/Caddyfile >/dev/null 2>&1
      while [ $# -gt 0 ]; do
        { printf '%s HTTP/1.1\\r\\nHost: site\\r\\nConnection: close\\r\\nAccept-Encoding: br\\r\\n' "$1"
          [ -z "$2" ] || printf '%s\\r\\n' "$2"
          printf '\\r\\n'; } | nc 127.0.0.1 8080
        echo
        shift 2
      done`;
    const run = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--network",
        "none",
        "-v",
        `${srv}:/srv:ro`,
        "-v",
        `${join(root, "deploy/web/Caddyfile")}:/etc/caddy/Caddyfile:ro`,
        "caddy:2-alpine",
        "sh",
        "-c",
        ask,
        "sh",
        ...refusals.flatMap(([line, header]) => [line, header]),
      ],
      { encoding: "utf8" },
    );
    const answers = run.stdout.split(/^HTTP\/1\.1 /m).slice(1);
    const got = refusals.map(([line, header], i) => {
      const answer = answers[i] ?? "";
      const [head, ...rest] = answer.split("\r\n\r\n");
      // Without the newline that `echo` added.
      const body = rest.join("\r\n\r\n").slice(0, -1);
      const said = /^content-length: (\d+)/im.exec(head)?.[1];
      expect(Number(said), `${line} ${header}`).toBe(body.length);
      return [
        line,
        header,
        Number(answer.slice(0, 3)),
        /^content-encoding: (.*?)\r?$/im.exec(head)?.[1],
        // The text of a 416 is the server's own.
        refusals[i][4] < 0 ? -1 : body.length,
      ];
    });
    expect(got, run.stderr).toEqual(refusals);
  }, 30_000);
});

describe("no domain is hard-coded", () => {
  const matches = (file: string) => read(file).match(domain) ?? [];

  // apt's package for Docker Engine, not a host.
  const allowed: Record<string, string[]> = {
    "deploy/vps-bootstrap.sh": ["docker.io"],
    // The sites the Browser app may frame: the CSP has to name them.
    "deploy/web/Caddyfile": ["knockouts.vercel.app", "2dolist.org"],
  };
  // Every file under deploy/ but .env.example, which has its own tests below.
  const hosted = [
    ...listed("deploy").filter((f) => f !== "deploy/.env.example"),
    "apps/api/Dockerfile",
    "apps/gpt2/Dockerfile",
    ...listed("scripts/media"),
  ].filter((f) => existsSync(join(root, f)));

  it("looks at every deploy file", () => {
    expect(hosted).toEqual(
      expect.arrayContaining([
        "deploy/Caddyfile",
        "deploy/edge/api.caddy",
        "deploy/smoke-browser.mts",
        "deploy/smoke.sh",
        "deploy/vps-bootstrap.sh",
        "deploy/web/Caddyfile",
        "scripts/media/sync.sh",
      ]),
    );
  });

  it.each(hosted)("%s", (file) => {
    const fine = allowed[file] ?? [];
    expect(matches(file).filter((m) => !fine.includes(m))).toEqual([]);
  });

  it("deploy/.env.example names only example hosts", () => {
    const found = matches("deploy/.env.example");
    expect(found.length).toBeGreaterThan(0);
    for (const host of found) {
      expect(host).toMatch(
        /^(([a-z0-9-]+\.)*example\.com|beselflan\.github\.io|ghcr\.io)$/i,
      );
    }
  });

  it("deploy/.env.example has no address except loopback", () => {
    const addresses = read("deploy/.env.example").match(/\b\d+(\.\d+){3}\b/g);
    expect((addresses ?? []).filter((a) => a !== "127.0.0.1")).toEqual([]);
  });

  it("deploy/.env.example documents every variable the stack reads", () => {
    const used = new Set(
      readdirSync(join(root, "deploy"))
        .filter((f) => /^docker-compose.*\.yml$/.test(f))
        .flatMap((f) => [
          ...read(`deploy/${f}`).matchAll(/\$\{([A-Z0-9_]+)[:}]/g),
        ])
        .map((m) => m[1]),
    );
    expect(used.has("EDGE_NETWORK")).toBe(true);
    for (const name of used) expect(envKeys).toContain(name);
  });

  it("deploy/.env.example keeps COMPOSE_FILE commented out", () => {
    // An empty COMPOSE_FILE= makes Compose fail with "is a directory".
    const example = read("deploy/.env.example");
    expect(example).not.toMatch(/^COMPOSE_FILE=/m);
    expect(example).toContain(
      "# COMPOSE_FILE=docker-compose.yml:docker-compose.edge.yml",
    );
    expect(example).toContain(
      "# COMPOSE_FILE=docker-compose.yml:docker-compose.web.yml",
    );
  });
});

// The runbook (#140) must stay true of the files it describes, and must not
// leak where the owner's real site runs. The checks read the text of the doc.
describe("docs/DEPLOY.md", () => {
  const doc = read("docs/DEPLOY.md");

  it("names every env key and every deploy file", () => {
    // A key is a whole word: API_SITE is not found inside BESELFOS_API_SITE.
    const missingKeys = envKeys.filter(
      (key) => !new RegExp(`(^|[^A-Z0-9_])${key}(?![A-Z0-9_])`, "m").test(doc),
    );
    expect(missingKeys, "keys the doc does not name").toEqual([]);

    // A path is whole too: deploy/web/Dockerfile is not found inside
    // deploy/web/Dockerfile.dockerignore. A `.` that ends a sentence is fine.
    const files = listed("deploy");
    const missingFiles = files.filter((file) => {
      const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return !new RegExp(`${escaped}(?![A-Za-z0-9/-]|\\.[A-Za-z])`).test(doc);
    });
    expect(missingFiles, "files the doc does not name").toEqual([]);

    // A guard against a listing that found nothing and passed for it.
    expect(envKeys.length).toBeGreaterThanOrEqual(18);
    expect(files.length).toBeGreaterThanOrEqual(17);
  });

  it("names no real host", () => {
    const hosts = doc.match(domain) ?? [];
    expect(hosts.length).toBeGreaterThan(0);
    const allowed =
      /^(([a-z0-9-]+\.)*example\.com|beselflan\.github\.io|ghcr\.io|docker\.io|([a-z0-9-]+\.)*resend\.(com|dev))$/i;
    expect(
      hosts.filter((h) => !allowed.test(h)),
      "hosts that are not example hosts",
    ).toEqual([]);

    // A pasted server address is a leak too: only loopback and the three
    // documentation ranges (RFC 5737) may appear.
    const addresses = doc.match(/\b\d+(\.\d+){3}\b/g) ?? [];
    expect(
      addresses.filter(
        (a) =>
          a !== "127.0.0.1" &&
          !/^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(a),
      ),
      "addresses that are not loopback or documentation addresses",
    ).toEqual([]);
  });

  it("literal blocks are deploy/edge/api.caddy and web.caddy with the host written in", () => {
    // What a shared Caddy needs when it cannot take the env variables: the file's
    // block with the host written in. Comments and blank lines do not count.
    const lines = (text: string) =>
      text
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l !== "" && !l.startsWith("#"));
    const blocks = [
      ...doc.matchAll(/^```caddy[ \t]*\n([\s\S]*?)^```[ \t]*$/gm),
    ];
    expect(blocks.length).toBeGreaterThanOrEqual(2);

    for (const [host, file, placeholder] of [
      ["api.example.com", "deploy/edge/api.caddy", "{$BESELFOS_API_SITE} {"],
      ["example.com", "deploy/edge/web.caddy", "{$BESELFOS_WEB_SITE} {"],
    ]) {
      const source = lines(read(file));
      expect(source, `${file} opens with its site line`).toContain(placeholder);
      const mine = blocks
        .map((b) => lines(b[1]))
        .filter((block) => block[0] === `${host} {`);
      expect(mine, `the doc has one caddy block for ${host}`).toHaveLength(1);
      expect(mine[0], `the block for ${host} follows ${file}`).toEqual(
        source.map((l) => (l === placeholder ? `${host} {` : l)),
      );
    }
  });
});
