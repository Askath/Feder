# MCP review fixes (PR 68)

- Preserve data and identity invariants across supported database versions; reject future schemas. Pre-versioned releases cannot honor the new gate.
- Refresh collection caches based on changes across connections, regardless of editor state, and apply remote content without resetting editor state.
- Copy a conflicted draft with independent owned attachments; reject invalid image imports using a shared decoder.
- Offer explicit project allowlists and read-only access, standard tool hints and structured responses, atomic patches and bounded search.
- Keep the existing stdio/shared-storage architecture for this branch. A stable local API, packaging, and agent evaluations remain follow-ups. Optional local image imports must be explicitly restricted to configured directories.
