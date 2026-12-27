# The site image for topology (b): the static export, served by Caddy as a user
# that is not root. Build it with Compose from the repo root (the local override
# has the command), not with plain `docker build`: a host without buildx falls
# back to the legacy builder, which ignores Dockerfile.dockerignore and rejects
# `RUN --mount`. Dockerfile.dockerignore next to this file is the allowlist.
# NEXT_PUBLIC_API_URL is baked into the export and becomes the Content-Security-
# Policy's API origin (deploy/web/Caddyfile), so an image is built for one API
# host.
FROM node:24-alpine AS build
WORKDIR /app
# npm ci checks the lockfile against every workspace, so each manifest is copied.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/bench/package.json apps/bench/
COPY apps/gpt2/package.json apps/gpt2/
COPY apps/web/package.json apps/web/
COPY packages/content/package.json packages/content/
RUN --mount=type=cache,target=/root/.npm npm ci --workspace web --omit=dev --ignore-scripts --no-audit --no-fund
COPY packages/content/src packages/content/src
COPY apps/web/next.config.ts apps/web/tsconfig.json apps/web/
COPY apps/web/src apps/web/src
COPY apps/web/public apps/web/public
COPY deploy/web/precompress.mts deploy/web/
# Declared this late on purpose: above npm ci, every change of API origin would
# invalidate the install layer.
ARG NEXT_PUBLIC_API_URL=
RUN node -e 'const u = process.env.NEXT_PUBLIC_API_URL ?? ""; let ok = u === ""; try { ok ||= new URL(u).origin === u; } catch {} if (!ok) { console.error("NEXT_PUBLIC_API_URL must be empty or an origin: scheme, host and optional port, with no path and no trailing slash"); process.exit(1); }'
ENV NEXT_TELEMETRY_DISABLED=1
# The compiler's cache stays between builds, so a build compiles what changed.
# docs/DEPLOY.md, section 6, says how to empty it. One per API origin (the id),
# so no image can get another origin's work; `locked`, because two builds would
# not see each other's lock. A changed lockfile empties it, in case a new
# version of a build tool goes unnoticed. fetch-cache would hold the answers to
# `fetch` calls made while building, which would go stale. Next is called
# directly, without npm, and the types are not checked: CI did that.
ARG CLEAR_NEXT_CACHE=
WORKDIR /app/apps/web
RUN --mount=type=cache,id=beselfos-next-${NEXT_PUBLIC_API_URL},target=/app/apps/web/.next/cache,sharing=locked \
    rm -rf .next/cache/fetch-cache \
 && { { [ -z "$CLEAR_NEXT_CACHE" ] && cmp -s /app/package-lock.json .next/cache/package-lock.json; } || rm -rf .next/cache/*; } \
 && cp /app/package-lock.json .next/cache/ \
 && SKIP_TYPECHECK=1 /app/node_modules/.bin/next build \
 && UV_THREADPOOL_SIZE=8 node /app/deploy/web/precompress.mts out

FROM caddy:2-alpine
ARG NEXT_PUBLIC_API_URL=
ENV API_ORIGIN=$NEXT_PUBLIC_API_URL
COPY deploy/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/out /srv
USER 65534:65534
EXPOSE 8080
# busybox wget, so it works on this base image. The short start interval makes
# `compose up --wait` return within half a second of the site being up.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --start-interval=500ms --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/"]
