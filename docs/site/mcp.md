# MCP server and agent skills

Connect a coding agent to your local Feder library through the Model Context
Protocol (MCP). You can look up a note by ID, compare decisions across projects
or review a plan in Feder while your agent updates it.

**Connect only trusted clients.** The server can read and write every project in
the selected library. Project IDs select records and do not limit permissions.

## Connect an MCP client

Back up your library before upgrading. The first time you open it with the new
version, Feder adds short IDs to saved notes. Imported source files stay unchanged.

1. Download or clone the [Feder repository](https://github.com/Askath/Feder). Use the version that matches your desktop app.
2. With Node.js 24 and pnpm installed, run `pnpm install --frozen-lockfile` from the Feder repository root.
3. Launch Feder and choose **File → Open Database Folder**. Copy the path of the folder containing `notes.sqlite`.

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

## Choose a default project

Use `list_projects` to find your project's short ID. Replace the ID in this
example and add the instructions to your working repository's `AGENTS.md`.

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

## Feder agent skills

[Connect the MCP server](#connect-an-mcp-client) and set your default project ID
in the target repository's `AGENTS.md`. The Feder repository includes the skills under
`.agents/skills`. To install the set in another Codex repository, run the following
from that repository's root. Replace the source path and review any local
customizations before upgrading.

```sh
mkdir -p .agents/skills
cp -R /path/to/Feder/.agents/skills/feder-* /path/to/Feder/.agents/skills/fill-out-template .agents/skills/
```

For a single skill, copy its directory instead. Start a fresh session. Ask in
plain language or select a skill by name. Use the actual IDs from your library
in place of the examples below.

### Find information without changing notes

| Skill                                                                                                | Example                                                                          |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [feder-library](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-library/SKILL.md)     | Show all my projects with IDs, folders, note counts and common tags.             |
| [feder-find-note](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-find-note/SKILL.md) | Read note `n8c1f0ad329ba` in project `p7e63b0a829fc`.                            |
| [feder-search](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-search/SKILL.md)       | Across all projects, compare decisions tagged release and cite the source notes. |

With only a note ID, ask `$feder-find-note Which project owns n8c1f0ad329ba? Look across the library.`
The server can find the owner with `list_projects` and `containingNoteId`.
A full note read still requires the exact project and note IDs. If a pair fails,
the agent should report the mismatch. Cross-project research uses `search_library`
with an explicit list of project IDs, optional query and tag, and pages of up to
100 summaries. These workflows are read-only by instruction. A connected client
still has write access to the library.

### Write and organize notes

| Skill                                                                                                    | Example                                                                   |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [feder-note-taking](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-note-taking/SKILL.md) | Save these meeting notes, tag them and attach the supplied diagram.       |
| [feder-organize](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-organize/SKILL.md)       | Create a Research project and a Fieldwork folder with a May subfolder.    |
| [feder-templates](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-templates/SKILL.md)     | Show available templates and create an agenda using the meeting template. |
| [fill-out-template](https://github.com/Askath/Feder/blob/main/.agents/skills/fill-out-template/SKILL.md) | Draft an implementation plan, wait for approval and track progress.       |
| [feder-cleanup](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-cleanup/SKILL.md)         | Consolidate repeated findings while keeping all decisions and open tasks. |
| [feder-split-note](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-split-note/SKILL.md)   | Turn this long reference into an overview with linked topic notes.        |
| [feder-mermaid](https://github.com/Askath/Feder/blob/main/.agents/skills/feder-mermaid/SKILL.md)         | Draw the approval flow for the split preview.                             |

These skills cover saved library content. Desktop settings, window controls,
library reset and unsaved editor buffers are outside the MCP interface.
Moving notes stays within one project. Individual writes check revisions.
A split creates several notes, so review any partial results before retrying.

### Plan and resume work with Feder

Save a rough note or insert **Implementation plan** with Cmd+T or Ctrl+T. Copy
the two IDs from its YAML. The skill parses the link below as text.
Replace both example IDs before sending it to the agent.

```text
$fill-out-template Draft [Search](feder://p7e63b0a829fc/n8c1f0ad329ba) for review.
```

For a new task, try `$fill-out-template Create a plan for keyboard search in this project's Feder library.`
Save the returned reference. Review and save your edits in Feder before approving
the work. In a later session, pass the same reference with “Resume” to continue
from the first unfinished phase.

The [two-session walkthrough](https://github.com/Askath/Feder/blob/main/.agents/skills/fill-out-template/walkthrough.md)
shows the expected note changes. Existing libraries keep their customized
templates. The skill adds missing progress fields to the task itself.
