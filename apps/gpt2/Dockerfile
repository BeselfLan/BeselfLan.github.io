# GPT-2 Chat's service (#241). Build from the repo root, with Compose (the local
# override has the service), not with plain `docker build`: the context is the
# root and Dockerfile.dockerignore next to this file is the allowlist. No
# weights in the image: deploy/docker-compose.gpt2.yml mounts them.
FROM node:24-alpine AS manifests
WORKDIR /app
# npm ci checks the lockfile against every workspace, so each manifest is copied.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/bench/package.json apps/bench/
COPY apps/gpt2/package.json apps/gpt2/
COPY apps/web/package.json apps/web/
COPY packages/content/package.json packages/content/

# The C++ program. Not built for the building machine's processor: x86-64-v3
# (AVX2 and FMA) runs on any server of the last ten years.
FROM node:24-alpine AS program
RUN apk add --no-cache g++
COPY apps/gpt2/cpp /cpp
RUN sh /cpp/build.sh /out/chat -march=x86-64-v3

FROM manifests AS build
RUN --mount=type=cache,target=/root/.npm npm ci --workspace gpt2 --ignore-scripts --no-audit --no-fund
COPY apps/gpt2/tsconfig.json apps/gpt2/tsconfig.build.json apps/gpt2/
COPY apps/gpt2/src apps/gpt2/src
# Its error handling is the API's, and the contract is the content package's.
COPY apps/api/src/middleware/errors.ts apps/api/src/middleware/
COPY packages/content/src/gpt2.ts packages/content/src/
RUN npm run build --workspace gpt2

FROM manifests AS runtime
ENV NODE_ENV=production PORT=8080 \
    GPT2_WEIGHTS=/weights/gpt2_124M.bin GPT2_PROGRAM=/app/chat
# What the program links to. The compiler stays behind.
RUN apk add --no-cache libstdc++
# The rm is the API image's (apps/api/Dockerfile says why).
RUN --mount=type=cache,target=/root/.npm npm ci --workspace gpt2 --omit=dev --ignore-scripts --no-audit --no-fund \
 && rm -rf node_modules/typescript node_modules/@types node_modules/undici-types \
      node_modules/@jridgewell node_modules/magic-string node_modules/jiti \
      node_modules/lightningcss* node_modules/detect-libc node_modules/nanoid \
      node_modules/picocolors node_modules/source-map-js node_modules/semver \
      node_modules/.bin/tsc node_modules/.bin/tsserver node_modules/.bin/jiti \
      node_modules/.bin/nanoid node_modules/.bin/semver
COPY --from=program /out/chat ./
COPY apps/gpt2/tokenizer apps/gpt2/tokenizer
COPY --from=build /app/apps/gpt2/dist apps/gpt2/dist
USER node
EXPOSE 8080
# /health never loads the model, so an idle service stays small.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/gpt2/dist/apps/gpt2/src/index.js"]
