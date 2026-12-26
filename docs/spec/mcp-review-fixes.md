# MCP review fixes (PR 68)

- Preserve data and identity invariants across supported database versions; reject future schemas. Pre-versioned releases cannot honor the new gate.
- Refresh collection caches based on changes across connections, regardless of editor state, and apply remote content without resetting editor state.
- Copy a conflicted draft with independent owned attachments; reject invalid image imports using a shared decoder.
- Offer explicit project allowlists and read-only access, standard tool hints and structured responses, atomic patches and bounded search.
- Keep the existing stdio/shared-storage architecture for this branch. A stable local API, packaging, and agent evaluations remain follow-ups. Optional local image imports must be explicitly restricted to configured directories.

## PR 70 follow-up

- Add regression cases for image structure and resource limits, overlapping editor undo,
  live search, identity repair revisions, attachment destination copying, strict atomic
  patch semantics, and pagination that avoids loading skipped bodies.
- Keep the existing public tools and desktop workflow; reject unsafe operations before
  saving and preserve unrelated Markdown exactly.
- Include the PNG/JPEG decoders in desktop packaging and bundle only the attachment
  parser helper for the main process. Smoke-test these runtime files in isolation.
- Verify the focused storage, MCP, Angular and Electron tests, build, lint, and both
  documentation builds. Run the new E2E cases when a graphical environment is available.
