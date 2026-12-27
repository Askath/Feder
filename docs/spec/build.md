# Production build

Run `pnpm build` to check Angular diagnostics. Use `pnpm build --stats-json` to inspect bundle inputs.

The editor loads Angular and CodeMirror at startup. Removing the unused router reduced the initial
bundle from 1,048.82 kB to 964.62 kB. The 980 kB warning threshold leaves about 15 kB for growth
before review. The 1.05 MB error limit and 4 kB component style warning remain unchanged.

The preview loads on demand. Its dependencies import CommonJS modules that Angular cannot fully
optimize. The production build allows these specific dependencies in `angular.json`.

- Mermaid imports `@braintree/sanitize-url`, `dayjs` and its plugins, `cytoscape-cose-bilkent`,
  `cytoscape-fcose` and `elkjs/lib/elk.bundled.js`.
- Unified imports `extend`.

Recheck the exceptions when upgrading Mermaid or Unified. Remove entries when upstream imports
switch to ES modules. Other CommonJS dependencies still trigger warnings.

## Release trust

Local directory builds are for development only. Release maintainers must protect
the `desktop-build` environment with trusted reviewers and release ref restrictions,
review the tagged source (including package hooks and the workflow) before approval,
protect release tags and require Desktop checks on merges, including Dependabot PRs.

For now, the macOS ARM64 DMG is distributed without Developer ID signing or
notarization. The app uses ad-hoc signing, as in previous unsigned releases, for
Apple silicon compatibility. No Apple account, certificate or notarization secrets
are required. The DMG is not signed. Gatekeeper may warn about or block installation;
this is not equivalent to a trusted Apple-notarized release. Restore Developer ID
signing and notarization before claiming Apple-verified distribution.

Dispatch Release Feder on a reviewed ref with an existing reviewed tag and leave
**rehearsal** checked. The disk image must pass integrity verification, read-only
mount, architecture and version checks. Review the build summary and test the
packaged app on macOS before publishing. Rehearsals skip release publication.
The release job depends on the entire matrix and cannot publish on a failed check.

Maintainers review weekly pnpm and action updates, current Electron support dates and
audit failures. A registry outage is an unknown result. Retry after service recovery.
For a temporary exception record the advisory, reachability analysis, named owner,
mitigation and expiry in a reviewed change. Do not waive missing advisory data.
