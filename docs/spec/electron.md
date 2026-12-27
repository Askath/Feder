# Electron references

- [Electron best practices](https://www.coddykit.com/blog/electron-best-practices-building-performant-secure-and-user-friendly-desktop-app-512568)
- [Advanced Electron architecture](https://blog.logrocket.com/advanced-electron-js-architecture/)

## Renderer isolation

All windows use the same sandboxed preferences. The built file entry sets its relative base
before locking subsequent base changes. Angular critical CSS inlining is off to avoid inline
script handlers. CodeMirror, Angular, diagrams and validated themes require inline styles.
Bundled icons and fonts load locally. Preview images may use memory blobs or data URLs.
Only explicit GitHub Raw theme requests need renderer network access. The AI provider runs
in the main process. Do not relax production policy for a development reload socket.

On macOS ARM64 run `pnpm run package`, then

```sh
FEDER_EXECUTABLE="$PWD/dist/desktop/mac-arm64/Feder.app/Contents/MacOS/Feder" \
  pnpm exec playwright test e2e/security/isolation.spec.ts --workers=1
```

This enables Chromium sandboxing in Playwright, checks the packaged process metrics and
rejects a sandbox override. Ordinary source fixtures may use Playwright's Linux CI default.
Run the preview, image and theme suites on the same package before release.

## Desktop request boundary

`electron/preload/index.js` maps each named method to a channel from `shared/ipc.ts`.
`electron/main/ipc-schemas.js` defines the runtime tuples and return values checked by
`ipc-router.js` around every handler in `notes-ipc.js`. Only the attached main frame
of a known window can invoke operations. Extra arguments and object fields fail validation.
Cancellation is a zero-argument command scoped to the sending window.

| Operations | Inputs and result |
| --- | --- |
| Projects, explorer and folders | Creation takes names and returns records. Reads and sorting require a project ID. Parent and destination folders must belong to it. |
| Open, copy, move, change, save and search | Project plus note ID for existing notes. Writes to note content or title require a positive integer expected revision. Creates take title and Markdown. Searches return matching note IDs within the project. |
| Templates | List summaries across the library or read a template by ID. |
| Image placement and lookup | Require project and note membership. Native selection returns an attachment reference or cancellation. Reads also require its attachment ID. |
| Markdown | Picker and Finder queue native paths. The page sees the basename. Finishing with a project imports a copy. Omitting it cancels. |
| Preferences, menu and AI | Strict preference records, named menu commands and typed AI modes. Credentials are write-only. Streaming uses a UUID. |

IDs are limited to 1,024 UTF-16 code units. Editor text has no file-size cutoff.
The CSS download and export limits are 100,000 UTF-8 bytes. The local editor limit
counts 100,000 UTF-16 code units. Native .md and .markdown inputs must be valid UTF-8
and at most 5 MiB. This is over 250 times the largest checked-in Markdown example
at the time of review. Existing SQLite records and legacy migrations remain readable.
PNG and JPEG inputs keep the stricter existing 16-million-pixel ceiling and 20 MiB
encoded limit. Raising it to 40 million would require at least 160 MB for one
RGBA buffer alone. Native imports read regular file descriptors asynchronously,
rejecting shrinkage and growth. File validation never writes the original.
