#!/bin/bash
# The Workspace and the desk, for the desktop's run beside them: each plugin at a pinned commit of its own
# repository, its front end built by that repository's own script, then `connect` (the person allows it in a
# browser: ci/connect.mjs), `upload` (built here with docker, into the deployment's own registry) and `launch`:
#   - open-meridian/finos-workspace's plugin (open-meridian/plugin), as instance `workspace`;
#   - open-meridian/dockview's plugin, the desk (open-meridian/plugin), as instance `desk`.
# No data plugin is launched: the run checks what each says with no dataset to read.
#
# Reads: RUN_DIR, KUBECONFIG, WORKSPACE_REPO, WORKSPACE_REV, DESK_REPO, DESK_REV.
# Writes the instances' names to $RUN_DIR/instances, and each plugin's roles to $RUN_DIR/roles (one line each:
# instance, then its roles), which ci/grant.mjs reads.
set -euo pipefail
: "${RUN_DIR:?}" "${KUBECONFIG:?}" "${WORKSPACE_REPO:?}" "${WORKSPACE_REV:?}" "${DESK_REPO:?}" "${DESK_REV:?}"
HERE="$(cd "$(dirname "$0")" && pwd)"
DASHBOARD=http://meridian.localhost
INSTANCES=(workspace desk)

# A repository at its pinned commit: directory, repository, commit.
fetch() {
  local dir="$1" repo="$2" rev="$3"
  git init -q "$dir"
  git -C "$dir" fetch -q --depth 1 "$repo" "$rev"
  git -C "$dir" checkout -q FETCH_HEAD
  test "$(git -C "$dir" rev-parse HEAD)" = "$rev"
}
fetch "$RUN_DIR/workspace-repo" "$WORKSPACE_REPO" "$WORKSPACE_REV"
fetch "$RUN_DIR/desk-repo" "$DESK_REPO" "$DESK_REV"
"$RUN_DIR/workspace-repo/open-meridian/ci/frontend.sh"
"$RUN_DIR/desk-repo/open-meridian/ci/frontend.sh"

meridian connect "$DASHBOARD" >"$RUN_DIR/connect.log" 2>&1 &
connecting=$!
node "$HERE/connect.mjs" "$RUN_DIR/connect.log" "$RUN_DIR/person.json" "$DASHBOARD"
wait "$connecting" || { echo "workspace-desk: meridian connect failed" >&2; sed -E 's/(code|state|code_challenge)=[^&[:space:]]*/\1=…/g' "$RUN_DIR/connect.log" >&2; exit 1; }

: >"$RUN_DIR/roles"
# A plugin uploaded and launched: its directory and its instance. Its name and version are its pyproject.toml's.
plugin() {
  local dir="$1" instance="$2"
  local name version roles
  name="$(sed -n 's/^name = "\(.*\)"/\1/p' "$dir/pyproject.toml" | head -1)"
  version="$(sed -n 's/^version = "\(.*\)"/\1/p' "$dir/pyproject.toml" | head -1)"
  roles="$(sed -n 's/^roles = \[\(.*\)\]/\1/p' "$dir/pyproject.toml" | head -1 | tr -d '" ' | tr ',' ' ')"
  meridian plugin upload --dir "$dir"
  meridian plugin launch "$name" "$version" --instance "$instance" --yes
  echo "$instance $roles" >>"$RUN_DIR/roles"
}
plugin "$RUN_DIR/workspace-repo/open-meridian/plugin" workspace
plugin "$RUN_DIR/desk-repo/open-meridian/plugin" desk
cat "$RUN_DIR/roles"

for instance in "${INSTANCES[@]}"; do
  echo "workspace-desk: waiting for ${instance}, at most 600s"
  kubectl -n meridian wait --for=condition=Available --timeout=600s "deployment/meridian-meridian-runtime-plugin-${instance}"
done
# Available is the workload's word; the dashboard's is its area showing the plugin's pages (ci/heard.mjs).
node "$HERE/heard.mjs" "$RUN_DIR/person.json" "$DASHBOARD" "${INSTANCES[@]}"
meridian plugin list
(IFS=,; echo "${INSTANCES[*]}") >"$RUN_DIR/instances"
