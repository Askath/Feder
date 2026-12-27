Feder is a macOS-first Markdown notes app. Each desktop profile can use a local SQLite library or connect to a PostgreSQL library through the Feder backend.

| Layer            | Decision                                       |
| ---------------- | ---------------------------------------------- |
| Language         | TypeScript                                     |
| Desktop shell    | Electron                                       |
| Interface        | Angular                                        |
| Markdown editor  | CodeMirror 6                                   |
| Preview          | unified with remark and rehype                 |
| Editing modes    | Source only, preview only, side-by-side        |
| Storage          | Local SQLite or PostgreSQL through an HTTP API |
| Search           | SQLite FTS5 or PostgreSQL full-text search     |
| AI integration   | Local MCP server and desktop AI tools          |
| Future platforms | iOS and a hosted web interface                 |

The selected library determines where the desktop sends note requests.

```mermaid
flowchart TD
    UI["Angular interface"] --> IPC["Electron preload / IPC"]
    IPC --> Choice["Desktop library connection"]
    Choice -->|Local| Service["SQLite note service"]
    Choice -->|Cloud| HTTP["Authenticated HTTP adapter"]
    HTTP --> Backend["Feder backend"]
    Backend --> PostgreSQL["PostgreSQL database"]
    MCP["MCP server"] --> Service
    Service --> DB["SQLite database"]
    Service --> Files["Attachment files"]
    UI --> Editor["CodeMirror editor"]
    Editor --> Preview["unified preview pipeline"]
```

**The interface**

An Inkdrop-inspired layout with a project/notebook sidebar, a note list, and an editor area. The explorer represents your centrally stored projects and notebooks rather than folders in a source-code repository.

CodeMirror edits the original Markdown text. The preview pipeline generates rendered HTML:

```text
remark-parse → remark-gfm → remark-rehype
→ rehype-sanitize → rehype-stringify
```

Preview output is never converted back into Markdown for saving. Lexical is outside the chosen architecture.

**Storage and organization**

The selected library owns the following data.

| Entity         | Purpose                                                   |
| -------------- | --------------------------------------------------------- |
| Projects       | Top-level workspaces with stable IDs                      |
| Notebooks      | Nested organization within projects                       |
| Notes          | Title, Markdown body, notebook, revision, timestamps      |
| Tags           | Labels, optionally with colors                            |
| Note–tag links | Allow multiple tags per note                              |
| Note versions  | Recover previous content                                  |
| Attachments    | Local files with SQLite metadata or PostgreSQL image rows |

Markdown import/export keeps your notes portable. Search ranks body matches within the current project. SQLite uses FTS5. PostgreSQL indexes bounded chunks of each note and combines their matches by note ID.

**Shared note service and MCP**

Angular accesses the selected library through a narrow Electron preload API. The standalone [Feder-MCP](https://github.com/Askath/Feder-MCP) server uses a pinned copy of the local SQLite service.

The MCP tools cover project discovery, listing/searching notes, reading, creating, updating, and listing tags. Individual note operations include a `projectId`. Updates include an `expectedRevision` to detect conflicting edits.

Each code repository can point to its documentation through `AGENTS.md`:

```markdown
## Project documentation

Use the notes app's MCP server.
Project ID: p7e63b0a829fc
```

MCP clients start the server over stdio. Automatic discovery pauses when Feder uses Cloud or its connection settings are unreadable. An explicit local folder keeps MCP on that SQLite copy even while the desktop uses Cloud.

**Performance**

Keep typing inside CodeMirror without copying the document into Angular state on every keystroke. Debounce saves and preview updates, virtualize long lists, and perform database work and indexing outside the renderer’s main thread.

**Future expansion**

Settings → Library switches between independent libraries. The [server guide](postgresql.md) covers a one-time migration to PostgreSQL. Switching back to Local opens the original SQLite data. Synchronization remains future work.

An iOS version can reuse Angular, CodeMirror, and the preview pipeline through a mobile shell such as Capacitor, with native adapters for storage and platform features. That mobile shell is a future choice, not a dependency for the first version.
