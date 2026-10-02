#!/usr/bin/env bash
# Tier 1 validation harness — human review persistence (migrations 009/010/011).
#
# WHAT THIS DOES: creates a NEW disposable PostgreSQL container, scaffolds the
# Supabase platform objects the migrations depend on but do not create, applies
# 009/010/011 VERBATIM in order, and runs catalog, permission, RPC, append-only,
# idempotency and evidence-identity assertions against them.
#
# WHAT THIS DOES NOT DO: it does not verify Supabase authentication, GoTrue
# token verification, PostgREST, or the real HTTP flow. Those need Tier 2.
#
# IT NEVER TOUCHES AN EXISTING CONTAINER. It refuses to start if a container
# with its name already exists, and it only ever removes the one it created.
#
# NO CREDENTIALS: the container uses trust auth on a loopback-only port with no
# published ports, so there is no password to store or redact.
#
# Usage:
#   bash scripts/human-review-tier1/run.sh            # create, apply, verify
#   bash scripts/human-review-tier1/run.sh --teardown # remove container + volumes
set -uo pipefail

CONTAINER='prequire-hra-tier1-c4'
IMAGE='postgres:16-alpine'
DB='hra_tier1'
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
MIGRATIONS="$REPO/migrations"

psql_in() { MSYS_NO_PATHCONV=1 docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U postgres -d "$DB" "$@"; }

if [[ "${1:-}" == '--teardown' ]]; then
  echo "== teardown: removing ONLY $CONTAINER and its anonymous volumes"
  docker rm -f -v "$CONTAINER" >/dev/null 2>&1 && echo "   removed" || echo "   not present"
  exit 0
fi

# ── guard: never reuse an existing container ────────────────────────────────
if docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  echo "REFUSING TO RUN: container $CONTAINER already exists."
  echo "Tier 1 requires a NEWLY created container. Run --teardown first."
  exit 2
fi

echo "== pre-existing containers left untouched:"
docker ps -a --format '   {{.Names}}' | grep -v "$CONTAINER" || true

echo "== creating disposable container $CONTAINER ($IMAGE)"
docker run -d --name "$CONTAINER" \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  -e POSTGRES_DB=postgres \
  "$IMAGE" >/dev/null || { echo "FAILED to start container"; exit 1; }

echo "== waiting for readiness"
for _ in $(seq 1 60); do
  if docker exec "$CONTAINER" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$CONTAINER" pg_isready -U postgres || { echo "FAILED readiness"; exit 1; }
echo "   server: $(docker exec "$CONTAINER" psql -tAU postgres -c 'show server_version')"

MSYS_NO_PATHCONV=1 docker exec -u postgres "$CONTAINER" createdb "$DB"

# ── copy inputs and prove byte identity inside the container ───────────────
echo "== copying migrations and harness SQL"
MSYS_NO_PATHCONV=1 docker exec "$CONTAINER" mkdir -p /tier1
for f in 009-qualification-inputs.sql 010-operator-capabilities.sql 011-human-review-persistence.sql; do
  docker cp "$(cygpath -w "$MIGRATIONS/$f" 2>/dev/null || echo "$MIGRATIONS/$f")" "$CONTAINER:/tier1/$f"
done
for f in 00-scaffold.sql 10-seed.sql 90-verify-catalog.sql 91-verify-rpc.sql 92-verify-roles.sql; do
  docker cp "$(cygpath -w "$HERE/$f" 2>/dev/null || echo "$HERE/$f")" "$CONTAINER:/tier1/$f"
done

echo "== checksum proof: host vs container (migrations only)"
HOST_SUMS="$(cd "$MIGRATIONS" && sha256sum 009-*.sql 010-*.sql 011-*.sql | awk '{print $1"  "$2}' | sed 's/[*]//')"
CONT_SUMS="$(docker exec "$CONTAINER" sh -c 'cd /tier1 && sha256sum 009-*.sql 010-*.sql 011-*.sql' | awk '{print $1"  "$2}')"
echo "--- host"; echo "$HOST_SUMS"
echo "--- container"; echo "$CONT_SUMS"
if [[ "$HOST_SUMS" != "$CONT_SUMS" ]]; then
  echo "FAILED: what is about to run is not what is in the repository."; exit 1
fi
echo "   MATCH — the files applied below are byte-identical to the repository"

# ── scaffold, then the three migrations VERBATIM, in order ─────────────────
echo "== 00 scaffold (NOT a migration; Supabase platform objects)"
psql_in -f /tier1/00-scaffold.sql >/dev/null || { echo "FAILED scaffold"; exit 1; }

for f in 009-qualification-inputs.sql 010-operator-capabilities.sql 011-human-review-persistence.sql; do
  echo "== applying $f VERBATIM"
  if psql_in -f "/tier1/$f" > "/tmp/tier1-$f.out" 2>&1; then
    echo "   exit 0"
    grep -iE 'ERROR|FATAL' "/tmp/tier1-$f.out" && echo "   ^^ unexpected diagnostics" || true
    tail -24 "/tmp/tier1-$f.out" | sed 's/^/   | /'
  else
    echo "   NON-ZERO EXIT — blocker, evidence preserved below"
    tail -40 "/tmp/tier1-$f.out" | sed 's/^/   | /'
    echo "   container $CONTAINER left running for inspection"
    exit 1
  fi
done

echo "== 10 seed"
psql_in -f /tier1/10-seed.sql | sed 's/^/   | /'

for f in 90-verify-catalog.sql 91-verify-rpc.sql 92-verify-roles.sql; do
  echo "== $f"
  if ! psql_in -f "/tier1/$f" > "/tmp/tier1-$f.out" 2>&1; then
    echo "   HARNESS ERROR in $f (not a migration failure) -- output:"
    grep -iE 'ERROR|FATAL' "/tmp/tier1-$f.out" | sed 's/^/   | /'
  fi
done

echo
echo "===== TIER 1 RESULTS ====="
psql_in -c "select id, verdict, assertion, evidence from tier1.results order by seq;" -P pager=off
echo
echo "===== SUMMARY ====="
psql_in -tAc "select verdict || ': ' || count(*) from tier1.results group by verdict order by verdict;"
FAILED="$(psql_in -tAc "select count(*) from tier1.results where verdict <> 'PASS';" | tr -d '[:space:]')"
echo "non-PASS assertions: $FAILED"
echo
echo "Container $CONTAINER is still running so evidence can be re-queried."
echo "Remove it with: bash scripts/human-review-tier1/run.sh --teardown"
exit 0
