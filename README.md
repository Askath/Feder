<h1 align="center">
  <img src="assets/feder.svg" alt="" width="96" height="96"><br>
  Feder
</h1>

<p align="center">
  <strong>Markdown notes that stay on your Mac.</strong><br>
  Write in plain text, preview as you type, and find notes across folders.
</p>

<p align="center">
  <a href="https://github.com/Askath/Feder/releases"><strong>Download for Apple silicon</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/site/first-note.md">Write your first note</a>
  &nbsp;·&nbsp;
  <a href="docs/site/shortcuts.md">Keyboard shortcuts</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/feder-dark.png">
  <img src=".github/images/feder-light.png" alt="Feder showing a salt marsh field note with Markdown on the left and a rendered schedule and packing list on the right.">
</picture>

## Make Feder your own

- [Import Markdown files](docs/site/import.md) and keep the originals untouched.
- [Create projects](docs/site/projects.md) to give each collection its own folders and search results.
- [Customize the editor](docs/site/settings.md) or [write a theme with CSS](docs/site/create-theme.md).

For local setup and development, see the [contributing guide](CONTRIBUTING.md).

## Connect an MCP client

Use Node.js 24 and run `pnpm install --frozen-lockfile` in this checkout. Launch
the matching desktop build first. Choose **Open Database Folder** in Feder and
copy the path of the folder containing `notes.sqlite`. Back up the library before
upgrading. The first open adds short IDs to stored Markdown in a transaction.
Imported source files stay unchanged.

Add this stdio entry to your client's MCP configuration, replacing both absolute
paths. The client starts the server. You can also run the same command directly
with `node /path/to/Feder/mcp/server.mts "/path/to/library"` (it waits for MCP
messages on stdin).

```json
{
  "mcpServers": {
    "feder": {
      "command": "node",
      "args": ["/path/to/Feder/mcp/server.mts", "/path/to/library"]
    }
  }
}
```

Connect only trusted clients. The local process can read and write **all projects**
in that library. Project IDs select records and do not limit client permissions.
Use `list_projects` to find your project's short ID. Example for your repository's
`AGENTS.md`:

> Use the Feder MCP server with projectId `p7e63b0a829fc`. For a Markdown
> reference, pass its project_id and note_id as projectId and noteId to
> read_note. Check the project before following links. Never select by title.
> Use list_notes, search_notes and list_tags to find context. Use list_templates
> with the target project, then read_template with the selected template's
> returned projectId and noteId. Copy its body into create_note in the target
> project. Leave the template and linked context unchanged.
> Reread the plan before resuming. Preserve YAML and the developer's wording.
> Send the full Markdown and the last read revision as expectedRevision to
> update_note. On conflict, reread and reconcile changes before retrying.

Feder checks the open note for newer revisions about once per second while idle.
If you have unsaved edits, choose **Save a copy** to keep both versions, or
**Cancel** to keep editing locally. **Reopen saved version** discards your draft.
Run `pnpm test:mcp` to type-check the server and exercise the stdio workflow
against a temporary library.
