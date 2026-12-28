#!/usr/bin/env bash
# Topology (b) end to end on one loopback port, under its own Compose project:
# builds the API, GPT-2 and site images (one at a time, the host is short of
# memory), brings the stack up, and proves with curl and a real browser that the
# site carries its security headers and caching, that a demo plays through the
# API, that the policy lets the Browser app show its sites (stand-ins: no real
# site is contacted) and nothing else, that the worker of GPT-2 Chat's race runs, that a tiny
# model's reply streams from GPT-2's service through both Caddys and stops when
# the visitor leaves, that the service is shut in, stops at once with visitors
# in line, and that the site is fine without it, that the site stays up and
# shows "Demo offline" once the API is stopped, and that tearing the project
# down leaves nothing of it behind. Prints
# SMOKE_WEB_OK.
# Needs docker (with compose), curl, node and `npm ci` (for Playwright's
# Chromium). It uses only its own project and one port on 127.0.0.1 (at least
# 1024). It never touches another project, network or image, never publishes a
# port on 80 or 443, and runs every one-off container with no network.
# Usage: SMOKE_PORT=<port> SMOKE_PROJECT=<name> deploy/smoke-web.sh
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
project=${SMOKE_PROJECT:-beself-22-web}

# Compose lets shell variables override --env-file, so none of ours may leak in:
# a shell NEXT_PUBLIC_API_URL would bake the wrong origin into the image.
unset API_SITE WEB_SITE WEB_IMAGE NEXT_PUBLIC_API_URL HTTP_PORT HTTPS_PORT \
  PUBLIC_MEDIA_BASE_URL CORS_ORIGINS API_IMAGE MEDIA_HOST_DIR EDGE_NETWORK \
  RESEND_API_KEY CONTACT_TO CONTACT_FROM ADMIN_TOKEN DMOJ_USER GITHUB_USER \
  MEDIA_SYNC_TARGET GPT2_IMAGE GPT2_WEIGHTS_DIR COMPOSE_FILE COMPOSE_PROFILES \
  COMPOSE_PROJECT_NAME
# A local image needs no provenance attestation, and making one takes time. Not
# `provenance: false` in a Compose file: that needs a newer Compose than CI's.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

# Refused before anything runs: a port below 1024 is a host service's.
if [[ -n ${SMOKE_PORT:-} ]] && { ! [[ $SMOKE_PORT =~ ^[0-9]+$ ]] || ((10#$SMOKE_PORT < 1024 || 10#$SMOKE_PORT > 65535)); }; then
  echo "SMOKE WEB FAIL: SMOKE_PORT must be a number from 1024 to 65535, not $SMOKE_PORT" >&2
  exit 1
fi

for tool in docker curl node; do
  command -v "$tool" >/dev/null || { echo "SMOKE WEB FAIL: needs $tool" >&2; exit 1; }
done
[[ -d $root/node_modules/@playwright/test ]] || { echo "SMOKE WEB FAIL: run npm ci first (Playwright is missing)" >&2; exit 1; }

port=${SMOKE_PORT:-$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}
api=http://127.0.0.1:$port
site=http://web.localhost:$port

work=$(mktemp -d)

compose() {
  docker compose -p "$project" --env-file "$work/env" \
    -f "$root/deploy/docker-compose.yml" -f "$root/deploy/docker-compose.web.yml" \
    -f "$root/deploy/docker-compose.local.yml" -f "$root/deploy/docker-compose.gpt2.yml" "$@"
}
cleanup() {
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
fail() {
  echo "SMOKE WEB FAIL: $1" >&2
  compose logs --tail 20 >&2 2>/dev/null || true
  exit 1
}

# The three real demos, read-only, from this checkout.
cat >"$work/env" <<ENV
API_SITE=:80
WEB_SITE=http://web.localhost
HTTP_PORT=$port
PUBLIC_MEDIA_BASE_URL=$api/media/files
CORS_ORIGINS=$site
NEXT_PUBLIC_API_URL=$api
MEDIA_HOST_DIR=$root/apps/web/public/media
GPT2_WEIGHTS_DIR=$work/weights
ENV

# A tiny model for GPT-2's service, which runs as another user.
mkdir -m 755 "$work/weights"
node "$root/deploy/smoke-gpt2.mts" weights "$work/weights" || fail "no model for GPT-2"
chmod 644 "$work/weights"/*

# One image at a time. Compose builds with BuildKit, which honours the
# allowlist beside each Dockerfile.
for service in api gpt2 web; do
  compose build "$service" >"$work/build-$service.log" 2>&1 || {
    tail -n 40 "$work/build-$service.log" >&2
    fail "the $service image did not build"
  }
  echo "$service: $(grep -m1 'transferring context: [0-9.]*[kMG]*B ' "$work/build-$service.log" || echo 'context size not found')"
done

compose up -d --no-build --wait --wait-timeout 180 || fail "the stack did not come up healthy"

# 2. The API, through Caddy, with the three real demos.
health=$(curl -sS -w '\n%{http_code}' "$api/health") || fail "/health did not answer"
[[ ${health##*$'\n'} == 200 ]] || fail "/health is not 200: $health"
[[ $health == *'"ok":true'* && $health == *'"mediaCount":3'* ]] || fail "/health body: $health"

# 3. The site, by its own host name: HTML, and every security header.
status=$(curl -sS -o "$work/index.html" -D "$work/index.headers" -w '%{http_code}' -H "Host: web.localhost:$port" "$api/") || fail "the site did not answer"
[[ $status == 200 ]] || fail "the site is $status"
grep -qi '^content-type: text/html' "$work/index.headers" || fail "the site is not text/html"
for header in content-security-policy strict-transport-security x-content-type-options \
  x-frame-options referrer-policy permissions-policy cross-origin-opener-policy; do
  grep -qi "^$header:" "$work/index.headers" || fail "the site sends no $header"
done
grep -qi "^content-security-policy:.*connect-src 'self' ${api}[;[:space:]]" "$work/index.headers" \
  || fail "the CSP's connect-src does not name $api: $(grep -i '^content-security-policy' "$work/index.headers")"
# The sites the Browser app may frame: the image sends the file's list.
frames=$(sed -n 's/^[[:space:]]*Content-Security-Policy .*\(frame-src [^;]*\);.*/\1/p' "$root/deploy/web/Caddyfile")
[[ -n $frames ]] || fail "deploy/web/Caddyfile has no frame-src"
grep -qF -- "; $frames;" "$work/index.headers" || fail "the CSP does not have: $frames"

# 4. Caching: hashed names for good, everything else revalidated.
asset=$(grep -o '/_next/static/[^"]*\.js' "$work/index.html" | sed -n 1p) || true
[[ -n $asset ]] || fail "no /_next/static/ script in the page"
curl -sS -o /dev/null -D "$work/asset.headers" -H "Host: web.localhost:$port" "$api$asset" || fail "$asset did not answer"
grep -qi '^cache-control: public, max-age=31536000, immutable' "$work/asset.headers" || fail "$asset is not immutable"
grep -qi '^cache-control: no-cache' "$work/index.headers" || fail "/ is not no-cache"

# 4a. Encodings: the ready-made Brotli copy for who takes br, gzip or plain
# bytes for who does not, and only the encoding differs. The largest script,
# because a small one has no copy.
script=$(compose exec -T web sh -c 'cd /srv && ls -S _next/static/chunks/*.js | sed -n 1p') || fail "no script in the image"
compose exec -T web cat "/srv/$script" >"$work/plain.js" || fail "cannot read $script"
compose exec -T web cat /srv/404.html >"$work/plain-404.html" || fail "cannot read 404.html"
# get <name> <Accept-Encoding> <path> [curl option...]: leaves <name>.body and
# <name>.headers, and prints the status.
get() {
  local name=$1 accept=$2 path=$3
  shift 3
  curl -sS -o "$work/$name.body" -D "$work/$name.headers" -w '%{http_code}' \
    -H "Host: web.localhost:$port" -H "Accept-Encoding: $accept" "$@" "$api$path"
}
# has <name> <header line>: the whole line, in any case.
has() { tr -d '\r' <"$work/$1.headers" | grep -qixF -- "$2"; }
encoded() { grep -qi '^content-encoding:' "$work/$1.headers"; }
etag() { tr -d '\r' <"$work/$1.headers" | sed -n 's/^[Ee][Tt]ag: //p'; }
browser='gzip, deflate, br, zstd'
for row in "br|$browser" 'gzip|gzip' 'none|identity'; do
  want=${row%%|*}
  accept=${row#*|}
  [[ $(get "$want" "$accept" "/$script") == 200 ]] || fail "$script ($accept) is not 200"
  if [[ $want == none ]]; then
    encoded none && fail "$script is encoded for identity"
  else
    has "$want" "content-encoding: $want" || fail "$script ($accept) is not $want"
  fi
  has "$want" 'content-type: text/javascript; charset=utf-8' || fail "$script ($accept) has the wrong type"
  has "$want" 'cache-control: public, max-age=31536000, immutable' || fail "$script ($accept) is not immutable"
  has "$want" 'vary: Accept-Encoding' || fail "$script ($accept) sends no Vary"
  node -e 'const fs=require("fs"),z=require("zlib");const [f,how]=process.argv.slice(1);const b=fs.readFileSync(f);process.stdout.write(how==="br"?z.brotliDecompressSync(b):how==="gzip"?z.gunzipSync(b):b)' \
    "$work/$want.body" "$want" >"$work/unpacked.js" || fail "$script ($want) does not unpack"
  cmp -s "$work/unpacked.js" "$work/plain.js" || fail "$script ($want) has other bytes than the file"
done

# The page: the same headers whatever the encoding.
[[ $(get page-br br /) == 200 && $(get page-none identity /) == 200 ]] || fail "/ is not 200"
has page-br 'content-encoding: br' || fail "/ is not br"
for name in page-br page-none; do
  grep -viE '^(content-encoding|content-length|etag|accept-ranges|date):' "$work/$name.headers" | sort >"$work/$name.rest"
done
cmp -s "$work/page-br.rest" "$work/page-none.rest" || fail "/ has other headers with br"

# Each encoding has its own ETag, and the copy's one is honoured.
[[ -n $(etag br) && $(etag br) != "$(etag none)" ]] || fail "the br copy has no ETag of its own"
[[ $(get again br "/$script" -H "If-None-Match: $(etag br)") == 304 ]] || fail "the br copy is not revalidated"

# A copy is not a file to ask for, and a 404 stays as it was. No cache may keep
# one, under a hashed name either: a deploy or a rollback can bring a file back.
for path in "/$script.br" /_next/static/chunks/no-such-file.js /no-such-page; do
  [[ $(get missing br "$path") == 404 ]] || fail "$path is not 404"
  encoded missing && fail "$path is encoded"
  cmp -s "$work/missing.body" "$work/plain-404.html" || fail "$path is not 404.html"
  has missing 'cache-control: no-cache' || fail "a cache may keep the 404 of $path"
done
# Nor does a Range on a missing file take the header, or a piece of the page.
[[ $(get missing br /_next/static/chunks/no-such-file.js -H 'Range: bytes=999999999-') == 404 ]] || fail "a Range on a missing file is not answered with 404"
has missing 'cache-control: no-cache' || fail "a cache may keep the 404 of a Range on a missing file"
cmp -s "$work/missing.body" "$work/plain-404.html" || fail "a Range on a missing file does not get 404.html"

# A refused request still gets its answer through the proxy in front: no length
# is announced for a body that never comes.
[[ $(get refused br / -X POST) == 405 ]] || fail "a POST that takes br is not answered with 405"
[[ $(get refused br "/$script" -H 'If-Match: "other"') == 412 ]] || fail "a failed If-Match that takes br is not answered with 412"

# A video has no copy, so a range of it stays byte for byte.
[[ $(get video "$browser" /media/deadknight.mp4 -r 0-1023) == 206 ]] || fail "the site's video does not answer a Range with 206"
[[ $(wc -c <"$work/video.body") -eq 1024 ]] || fail "the site's video range is not 1024 bytes"
encoded video && fail "the site's video is encoded"

# 5. Range: Caddy answers 206 with the right headers.
range=$(curl -sS -o /dev/null -D - -r 0-1023 "$api/media/files/deadknight.mp4") || fail "the Range request failed"
grep -qi '^HTTP/[0-9.]* 206' <<<"$range" || fail "Range is not 206: $range"
grep -qi '^content-range: bytes 0-1023/' <<<"$range" || fail "no Content-Range: $range"

# 6. Who is reachable, and as whom. The site publishes nothing and is not root;
# only Caddy publishes, on one loopback port; the image holds only the export.
web=$(compose ps -q web)
caddy=$(compose ps -q caddy)
[[ -n $web && -n $caddy ]] || fail "the web or caddy container is missing"
[[ -z $(docker port "$web" 2>/dev/null || true) ]] || fail "the site publishes a port"
[[ $(docker port "$caddy") == "80/tcp -> 127.0.0.1:$port" ]] || fail "Caddy publishes: $(docker port "$caddy")"
[[ $(compose exec -T web id -u) != 0 ]] || fail "the site runs as root"
[[ $(docker image inspect -f '{{.Config.User}}' beselfos-web:local) == 65534:65534 ]] || fail "the site image user is not 65534:65534"
docker run --rm --network none --entrypoint sh beselfos-web:local -c \
  '! command -v node && ! command -v npm && test -f /srv/index.html && test -f /srv/404.html && ! test -e /app' \
  || fail "the site image holds Node or the sources, or lacks the export"

# 6a. GPT-2's service, through both Caddys: a reply arrives piece by piece and
# unencoded, each address has its own count, and a visitor who leaves stops it.
node "$root/deploy/smoke-gpt2.mts" live "$port" || fail "GPT-2 through the site"
# Within 5 s the log says so, with fewer tokens than the reply's 60.
for _ in {1..25}; do
  left=$(compose logs --no-log-prefix gpt2 | grep -F '"ended":"left"' || true)
  [[ $(grep -c . <<<"$left") -ge 2 ]] && break
  sleep 0.2
done
[[ $(grep -c . <<<"$left") -eq 2 ]] || fail "the log does not say left for both visitors who left"
while IFS= read -r line; do
  written=$(sed -n 's/.*"written":\([0-9]*\).*/\1/p' <<<"$line")
  [[ -n $written && $written -lt 60 ]] || fail "a reply that was left was written to its end: $line"
done <<<"$left"

# 6b. The service is shut in: no port, not root, nothing to write but /tmp, and
# no way out. Nothing outside is contacted: with no default route an address
# kept for documentation is refused before a packet leaves.
gpt2=$(compose ps -q gpt2)
[[ -n $gpt2 ]] || fail "the gpt2 container is missing"
[[ -z $(docker port "$gpt2" 2>/dev/null || true) ]] || fail "GPT-2's service publishes a port"
[[ $(compose exec -T gpt2 id -u) != 0 ]] || fail "GPT-2's service runs as root"
[[ $(docker image inspect -f '{{.Config.User}}' beselfos-gpt2:local) == node ]] || fail "the gpt2 image user is not node"
compose exec -T gpt2 sh -c 'touch /tmp/probe && ! touch /var/tmp/probe && ! touch /weights/probe && ! touch /app/probe' 2>/dev/null \
  || fail "GPT-2's service can write outside /tmp, or not in it"
[[ $(docker network inspect -f '{{json .IPAM.Config}}' "${project}_gpt2") != *'"Gateway":"'[0-9]* ]] || fail "the host has an address on GPT-2's network"
apiip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(compose ps -q api)")
compose exec -T gpt2 node -e '
const net = require("net");
const fs = require("fs");
const reaches = (host, port) => new Promise((done) => {
  const socket = net.connect({ host, port, timeout: 2000 });
  const end = (yes) => { socket.destroy(); done(yes); };
  socket.on("connect", () => end(true)).on("error", () => end(false)).on("timeout", () => end(false));
});
(async () => {
  const routes = fs.readFileSync("/proc/net/route", "utf8").split("\n").slice(1);
  const wrong = [];
  if (!(await reaches("127.0.0.1", 8080))) wrong.push("the probe reaches nothing at all");
  if (await reaches(process.argv[1], 8080)) wrong.push("it reaches the API");
  if (await reaches("192.0.2.1", 443)) wrong.push("it reaches an outside address");
  if (routes.some((r) => r.split("\t")[1] === "00000000")) wrong.push("it has a default route");
  if (wrong.length) { console.log(wrong.join(", ")); process.exit(1); }
})();
' "$apiip" || fail "GPT-2's service is not shut in"

# 7. A real browser plays a demo through the API, opens every site of the
# Browser app, gets a reply in GPT-2 Chat and runs the race there.
node "$root/deploy/smoke-browser.mts" online "$site" "$api" >"$work/browser-online.log" 2>&1 \
  || fail "$(cat "$work/browser-online.log")"
[[ $(docker inspect -f '{{.State.OOMKilled}}' "$web") == false ]] || fail "the site was killed for memory: raise mem_limit"
[[ $(docker inspect -f '{{.State.OOMKilled}} {{.RestartCount}}' "$gpt2") == "false 0" ]] || fail "GPT-2's service was killed or restarted"

# 7a. Stop GPT-2's service: the site does not notice, its path says so at once,
# and the site still starts.
before=$(docker inspect -f '{{.State.StartedAt}} {{.RestartCount}}' "$web")
# Stopped with one reply being written and others waiting, it ends at once, not
# after Docker's 10 s, and cuts each of them off as left.
node "$root/deploy/smoke-gpt2.mts" hold "$port" >"$work/hold.log" 2>&1 &
holder=$!
for _ in {1..100}; do
  grep -q holding "$work/hold.log" && break
  sleep 0.1
done
grep -q holding "$work/hold.log" || fail "no full line at GPT-2's service: $(cat "$work/hold.log")"
before_stop=$(compose logs --no-log-prefix gpt2 | grep -c '"ended":"left"' || true)
started=$(date +%s%N)
compose stop gpt2 >/dev/null || fail "could not stop GPT-2's service"
ms=$((($(date +%s%N) - started) / 1000000))
echo "gpt2: stopped in $ms ms with a reply being written and others waiting"
((ms < 5000)) || fail "GPT-2's service took $ms ms to stop"
[[ $(docker inspect -f '{{.State.ExitCode}}' "$gpt2") == 0 ]] || fail "GPT-2's service did not end by itself"
wait "$holder" || fail "$(cat "$work/hold.log")"
log=$(compose logs --no-log-prefix gpt2)
cut=$(grep -F '"ended":"left"' <<<"$log" | tail -n +$((before_stop + 1)) || true)
grep -q '"written":0,' <<<"$cut" || fail "no waiting visitor was cut off: $cut"
grep -q '"written":[1-9]' <<<"$cut" || fail "no reply was cut off while being written: $cut"
if grep -qF '"ended":"failed"' <<<"$log"; then fail "the stop made a reply fail"; fi
node "$root/deploy/smoke-gpt2.mts" down "$port" || fail "the site without GPT-2's service"
# Visitors left, were cut off by the stop and met no service: the site's Caddy
# logged none of their addresses. (All the rehearsal's are documentation ones.)
logged=$(compose logs --no-log-prefix web | grep -E '198\.51\.100\.|203\.0\.113\.' || true)
[[ -z $logged ]] || fail "the site's log holds a visitor's address: $(head -n 1 <<<"$logged")"
[[ $(get without br /) == 200 ]] || fail "the site went down with GPT-2's service"
node "$root/deploy/smoke-browser.mts" no-gpt2 "$site" "$api" >"$work/browser-no-gpt2.log" 2>&1 \
  || fail "$(cat "$work/browser-no-gpt2.log")"
[[ $(docker inspect -f '{{.State.StartedAt}} {{.RestartCount}}' "$web") == "$before" ]] || fail "the site restarted with GPT-2's service"
compose up -d --no-build --force-recreate --wait --wait-timeout 60 web >/dev/null 2>&1 \
  || fail "the site does not start without GPT-2's service"
[[ -z $(compose ps -q --status running gpt2) ]] || fail "starting the site started GPT-2's service"
[[ $(get alone br /) == 200 ]] || fail "the site started alone does not answer"

# 8. Stop the API: the site stays up, the API does not answer.
compose stop api >/dev/null || fail "could not stop the API"
[[ $(curl -sS -o /dev/null -w '%{http_code}' -H "Host: web.localhost:$port" "$api/") == 200 ]] || fail "the site went down with the API"
[[ $(curl -sS -o /dev/null -w '%{http_code}' "$api/health") != 200 ]] || fail "/health still answers with the API stopped"

# 9. The site says so: Play is offline, with its tooltip, and so is the tray.
node "$root/deploy/smoke-browser.mts" offline "$site" "$api" >"$work/browser-offline.log" 2>&1 \
  || fail "$(cat "$work/browser-offline.log")"

# 10. Tear down, and prove nothing of this project is left.
compose down -v --remove-orphans >/dev/null || fail "could not tear the project down"
label=label=com.docker.compose.project=$project
[[ -z $(docker ps -aq --filter "$label") ]] || fail "containers of $project are left"
[[ -z $(docker network ls -q --filter "$label") ]] || fail "networks of $project are left"
[[ -z $(docker volume ls -q --filter "$label") ]] || fail "volumes of $project are left"

echo SMOKE_WEB_OK
