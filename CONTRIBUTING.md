# Contributing

Thanks for contributing to Feder. Check the existing issues and the requirements in
[`docs/spec/`](docs/spec/) before starting. The [architecture document](docs/spec/architecture.md) describes the
target design; planned features may not be implemented yet.

## Getting started

The application is macOS-first and uses Angular, Electron, and pnpm. Install Node.js and pnpm,
then install the project dependencies:

```sh
pnpm install
```

Create a branch for your change. For work that needs a plan, write it as a Markdown file in
`docs/spec/` so others can review it.

```sh
git checkout -b your-branch-name
pnpm start
```

`pnpm start` runs the Angular development server. To build the application and open it in Electron,
run `pnpm run electron`. Electron loads the built files from `dist/browser/`; the development server
is not required for this command.

## Project structure

- `src/app/` contains Angular components, routes, and configuration. Keep component templates,
  styles, and unit tests beside their TypeScript files.
- `src/styles.css` contains global styles; `public/` contains static assets.
- `electron/main/` contains app startup, window setup, native Markdown import, and IPC handlers.
- `electron/preload/index.js` exposes the renderer's Electron API.
- `backend/` contains the Rust API, PostgreSQL migrations and one-time importer.
- `electron/storage/` contains shared Markdown and image helpers and legacy snapshot tools.

## Raven components

Feder installs `@askath/raven` from [the compiled package](vendor/askath-raven-0.3.0.tgz)
with the normal `pnpm install`. Contributors need no private registry credentials.
Import standalone controls in the component that owns the template. For example, add
`RvButton` to its imports and use `<button rv-button type="submit">Save</button>`.
Keep form handling and keyboard behavior in Feder.

To update Raven, put the new versioned tarball in `vendor/` and run
`pnpm add ./vendor/askath-raven-VERSION.tgz` with its actual filename. Remove the superseded
archive, update the link above and commit the new package with `package.json` and
`pnpm-lock.yaml`. Verify with `pnpm install --frozen-lockfile` and `pnpm build`.
See [application themes](docs/spec/themes.md) for the token mapping and theme checks.

### Check the Raven workspace

Use Raven’s solid surface for the editor and preview, frost for the library and note list,
and glass for floating controls and dialogs. Keep layout classes and typography shared.
Scope color tokens and syntax colors to each palette.

Run `pnpm test:e2e e2e/layout/settings/settings.spec.ts` to check theme switching and reduced transparency in
Electron. For visual review, open the same note in side-by-side view at a fixed window size
with custom CSS disabled. Compare Raven and Notebooks in both light and dark mode.

- Check that only colors change. Pane bounds, type sizes, toolbar position and corner radii should match.
- Resize the library and preview. Each pair of panes should meet at a single divider.
- Open Settings, tab through the controls and check the focus ring against the glass.
- With reduced transparency enabled, check that panels become opaque and text stays legible.

Refresh the four theme images in `.github/images/` when the workspace changes.
Keep guide images in `assets/guide/` aligned with the examples they illustrate.
Use a test library with sample notes and no personal data.

## Checks

For PostgreSQL and Electron tests, install stable Rust and run
`pnpm --dir backend install --frozen-lockfile --ignore-workspace`. Set `TEST_DATABASE_URL` to a
disposable PostgreSQL 17 database where the test user can create schemas. Each test drops its
own schema. For desktop use, follow the [server setup guide](docs/site/settings.md).

Add focused `*.spec.ts` tests for behavior changes. Add Playwright and axe checks for new
requirements where applicable. Test keyboard interaction and screen-reader behavior as well as
automated accessibility checks; changes must meet WCAG AA and pass axe checks.

```sh
pnpm test:unit  # Vitest unit tests, once
pnpm test:e2e   # Build and run Electron end-to-end and axe checks
pnpm test:all   # Run unit, PostgreSQL, main and Electron checks
pnpm lint       # Run Angular ESLint
pnpm build      # Build the application
```

`pnpm test` runs the Angular test runner in its normal mode. Electron end-to-end tests need a
desktop environment and use Electron's bundled Chromium; no separate browser download is needed.
All tests must pass before code is approved. Report any existing failures in your pull request.

## Pull requests

1. Keep the change scoped and update relevant documentation.
2. Run the checks above and resolve failures related to your change.
3. Use commit messages in the form `type(scope): subject`, such as
   `feat(editor): add note title` or `fix: correct startup path`.
4. Open a pull request describing the change, linking relevant issues, and listing the checks run.
   Include screenshots for visible UI changes.

## Documentation

Use the docmd CLI (0.10.3) from the repository root. Each serve command builds its own site before starting the server.

| Site           | Source       | Build              | Serve              | Output        |
| -------------- | ------------ | ------------------ | ------------------ | ------------- |
| Public guide   | `docs/site/` | `pnpm build-docs`  | `pnpm serve-docs`  | `guide-site/` |
| Internal specs | `docs/spec/` | `pnpm build-specs` | `pnpm serve-specs` | `spec-site/`  |

Run `pnpm --dir webpage install --frozen-lockfile`, `pnpm build-pages` and `pnpm test:pages`
to build and verify the combined GitHub Pages artifact at `pages-site/`. The public website
is published at `/Feder/` and the guide at `/Feder/guide/`. Only publish `pages-site/`;
never include `spec-site/` or the legacy `site/` directory.

## Security

Read [security reporting](SECURITY.md) and [desktop security](docs/spec/security.md) before sharing diagnostics.

## MCP integration

The [standalone MCP repository](https://github.com/Askath/Feder-MCP) owns the server,
contract tests, skills and examples. Run its integration tests with
`FEDER_CHECKOUT` set to this checkout and the disposable PostgreSQL test environment
configured. See the [MCP guide](docs/site/mcp.md) for client setup.
