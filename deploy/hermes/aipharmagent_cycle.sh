#!/usr/bin/env bash
# Hermes profile-local wrapper for the aipharmagent foundation cycle.
#
# Thin shim only: the scheduled contract lives in the versioned repository, so the profile wrapper
# cannot silently diverge. Install at
#   /root/.hermes/profiles/dkg-edge/scripts/aipharmagent_cycle.sh
# owner root, mode 0755. The Hermes job keeps its six-hour `0 */6 * * *` America/Toronto schedule,
# `no_agent: true` and `deliver: local`; the schedule lives in the job, not in this file.
#
# The wrapper covers the same inputs as `aipharmagent-ingest.service` (vault, PL 67 extraction,
# Reclamacie staging, foundation loop) through scripts/foundation-cycle.mjs, and each stage keeps its
# kernel lock, so a mistaken overlap with the systemd timer cannot double-fetch. Only ONE of the two
# schedules may be enabled at a time; see docs/hermes-operations.md section 1.
#
# This wrapper is the pharmacy scheduler. It enables the ingestion gate explicitly; the systemd unit
# keeps the gate off because it is only the fallback path (its timer is disabled while this job owns
# the schedule). A paused job or an accidental run then still defers instead of claiming a conversion.
set -uo pipefail

REPO="${AIPHARM_REPO:-/opt/aipharmagent-cg}"
case "$REPO" in
  /opt/aipharmagent-cg|/tmp/opencode/*) ;;
  *)
    echo "aipharmagent cycle: refused AIPHARM_REPO outside /opt/aipharmagent-cg" >&2
    exit 2
    ;;
esac
case "$REPO" in
  *..*)
    echo "aipharmagent cycle: refused traversal in AIPHARM_REPO" >&2
    exit 2
    ;;
esac
if [ ! -f "$REPO/scripts/foundation-cycle.mjs" ]; then
  echo "aipharmagent cycle: entrypoint missing at $REPO/scripts/foundation-cycle.mjs" >&2
  exit 2
fi
if [ -r "$REPO/.env" ]; then
  # Data-only parser: never source or eval an environment file as shell code.
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ''|'#'*) continue ;;
    esac
    if [[ "$line" =~ ^(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      key="${BASH_REMATCH[2]}"
      val="${BASH_REMATCH[3]}"
      if [[ "$val" =~ ^\"(.*)\"$ ]] || [[ "$val" =~ ^\'(.*)\'$ ]]; then
        val="${BASH_REMATCH[1]}"
      fi
      export "$key=$val"
    fi
  done < "$REPO/.env"
fi
export AIPHARM_HERMES_CONVERT="${AIPHARM_HERMES_CONVERT:-hermes}"
# Two conversions per run: 2 * 420 s worst case stays under the 900 s collect.mjs stage cap.
export AIPHARM_HERMES_MAX_PER_RUN="${AIPHARM_HERMES_MAX_PER_RUN:-2}"

exec /usr/bin/env node "$REPO/scripts/foundation-cycle.mjs" "$@"
