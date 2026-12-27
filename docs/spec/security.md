# Desktop security

Treat Markdown, images, themes, renderer requests and external clients as untrusted.
See [Electron boundaries](electron.md) for request validation and supported file limits.
Markdown passes through the sanitized preview pipeline. The native menu can disable
user CSS even if the app UI becomes unusable.

Keep the private application data directory accessible only to the OS user. Use
full-disk encryption. Quit Feder and all MCP processes before taking a consistent
backup of the complete library, including attachments and SQLite sidecars. Encrypt
backups and test recovery into a separate profile. These files contain plaintext.

Local diagnostics emit fixed event codes and timestamps to the console only.
Feder does not retain these events or send them to a service. Do not upload logs
or Playwright artifacts from a real library. MCP clients inherit filesystem access.
Use project scopes and read-only mode for research. Per-operation user consent for
MCP writes remains a future control.

## Verification

With Node 26 and pnpm, run the following in a clean checkout.

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm test:security
```

On Linux install Playwright's Chromium OS dependencies and run the last command
under Xvfb. The command builds the renderer, checks main and storage, and exercises
CSS, preview, navigation, isolation, imports, images and recovery using temporary
profiles. PR CI already runs these tests in its unit, main, storage and Linux
desktop jobs. Keeping them there avoids running the same tests twice.

For native release verification see [packaged isolation](electron.md) and
[release trust](build.md). Confirm private vulnerability reporting is enabled and
verify the reporting form from a non-maintainer account before publishing its URL.
