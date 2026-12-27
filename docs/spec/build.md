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
the `macos-release` environment with independent reviewers and release ref restrictions,
review the tagged source (including package hooks and the workflow) before approval,
and keep signing credentials exclusively in this environment. Protect release tags and
require Desktop checks on merges, including Dependabot PRs.

Use an Apple Developer Program account with a Developer ID Application certificate.
Set environment secrets `MAC_CERTIFICATE` (base64 PKCS#12 including private key),
`MAC_CERTIFICATE_PASSWORD`, `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD`.
Set environment variables `APPLE_TEAM_ID` and `APPLE_DEVELOPER_NAME` to the team ID and
certificate holder name without the Developer ID prefix or team suffix.
Never attach certificate material, passwords or raw keychain output to reports.

Dispatch Release Feder on a reviewed ref with an existing reviewed tag and leave
**rehearsal** checked. The notarization service receives the real DMG. The resulting
stapled disk image must pass read-only mount, signature, identity, runtime, Gatekeeper,
architecture and version checks. Review the redacted success summary and attach it to
the PR. Rehearsals skip release publication. The release job depends on the entire
matrix and cannot publish on a failed check.

Maintainers review weekly pnpm and action updates, current Electron support dates and
audit failures. A registry outage is an unknown result. Retry after service recovery.
For a temporary exception record the advisory, reachability analysis, named owner,
mitigation and expiry in a reviewed change. Do not waive missing advisory data.
