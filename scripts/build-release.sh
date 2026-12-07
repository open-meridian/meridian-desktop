#!/bin/bash
# The release build, as the release workflow's build job runs it, and as ci's package job runs it in bridge mode.
# BRIDGE=true builds unsigned, with no updater key; otherwise the build is signed, carries UPDATE_PUBLIC_KEY and
# is marked signed. Usage: BRIDGE=true|false scripts/build-release.sh ELECTRON_BUILDER_FLAGS...
set -euo pipefail
npm run notices
if [ "$BRIDGE" = true ]; then
  # No signing variable is defined at all: electron-builder takes an empty CSC_LINK as a path.
  unset CSC_LINK CSC_KEY_PASSWORD WIN_CSC_LINK WIN_CSC_KEY_PASSWORD APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID UPDATE_PUBLIC_KEY
  export CSC_IDENTITY_AUTO_DISCOVERY=false
  npx electron-builder "$@" --publish never -c.mac.notarize=false
else
  printf '%s\n' "$UPDATE_PUBLIC_KEY" > build/update-key/update-key.pem
  npx electron-builder "$@" --publish never -c.mac.notarize=true -c.extraMetadata.signedBuild=true
fi
