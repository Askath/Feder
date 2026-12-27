# PostgreSQL migration checklist

These checks cover the implementation and disposable test databases. Before deploying to a real library, follow the [backup and upgrade instructions](postgresql.md).

- [x] Implement the asynchronous [NoteLibrary contract](https://github.com/Askath/Feder/blob/main/src/app/notes.types.ts) on a backend and provide an HTTP adapter through [NOTE_LIBRARY](https://github.com/Askath/Feder/blob/main/src/app/electron-api.ts). Keep menus and file pickers in Electron.
- [x] Add PostgreSQL storage, schema migrations and indexes.
- [x] Provide PostgreSQL full-text search alongside [SQLite FTS5](https://github.com/Askath/Feder/blob/main/electron/storage/body-search.cjs). Keep every-term prefix matching, front matter exclusion and ranked `{ noteId }` results for `searchNoteBodies({ projectId, query })`.
- [x] Authenticate callers and authorize each project operation.
- [x] Check `expectedRevision` atomically on updates.
- [x] Migrate SQLite data and verify IDs, original Markdown, timestamps, revisions, folders and tags.
- [x] Keep SQLite available for offline use through Settings → Library.
- [x] Run [libraryContract](https://github.com/Askath/Feder/blob/main/electron/storage/library-contract.test.cjs) against both adapters.
- [x] Compare both adapters with the [shared workload](https://github.com/Askath/Feder/blob/main/scripts/search-workload.mjs) at the storage boundary. The [desktop benchmark](performance.md) separately covers rendering.
