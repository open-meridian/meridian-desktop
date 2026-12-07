'use strict';
// Whether this build says it is signed. Only the release workflow marks a build signed, by setting `signedBuild`
// in the packed package.json when every operating system's signing secrets are set; every other build (an unsigned
// preview release, a local `npm run pack`, a run from source) says it is unsigned. Pure functions: tested in
// test/unit/build.test.mjs.
const UNSIGNED = 'Unsigned build';

function label(pkg) { return pkg?.signedBuild === true ? null : UNSIGNED; }

// The About panel's options: the panel macOS's app menu opens.
function about(pkg) {
  return { applicationName: 'Meridian Desktop', applicationVersion: String(pkg?.version || ''), version: label(pkg) || '' };
}

module.exports = { label, about };
