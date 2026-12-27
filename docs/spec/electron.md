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
