# Run commands

Press **⌘K** to find an action by name. The command picker opens with `>` already in the search field. If you’re already searching notes with **⌘O**, start your query with `>` to switch to commands.

![Commands filtered by the word toggle, with matching actions listed below the search field](/assets/guide/commands.png)

## Try a command

1. Open a saved note and press **⌘K**.
2. Type `toggle` after the `>`. Use **↑** or **↓** to highlight **Toggle favorite**.
3. Press **Return**. The star beside the title changes. Run the same command again to undo the change.

Clicking a result also runs it. Press **Esc** to leave without running anything. Move, pin and favorite actions appear once the note has been saved.

## Useful searches

| Enter in Open note | What you can do                                                        |
| ------------------ | ---------------------------------------------------------------------- |
| `> preview only`   | Read the rendered note with the editor hidden.                         |
| `> side`           | Choose **Side-by-side view** to bring the editor and preview together. |
| `> folder`         | Create a folder or move a saved note.                                  |
| `> theme`          | Switch between light and dark mode.                                    |
| `> template`       | Choose a saved template from any project.                              |

Remove the leading `>` to [search saved notes](search.md). To insert a Markdown block while writing, type `/` at the start of an empty line in the [editor](markdown.md).

## Place an image

Put the cursor where you want the image, or select text to replace. Press **⌘K**, type `place image` and choose **Place Image**. If the note is new, Feder asks you to save it first.

Choose a PNG or JPEG up to 20 MB. Edit the text inside the square brackets to describe the image, then save the note. Leave the attachment ID in parentheses unchanged.

![A saved note with the image reference in the editor and the local copy in the preview](/assets/guide/place-image.png)

Feder keeps a copy in the library, so you can move or delete the original. Each image belongs to one note. To use it in another note, run **Place Image** again.

## Reuse a note as a template

Imported libraries may include **Bug fix**, **Codebase exploration**, **Implementation plan** and **Refactoring plan** at the top level of the Default project. Your edits survive restarts.

To create your own template, start a note with this YAML front matter and save it with a descriptive title.

```markdown
---
template: yes
---

## Discussion

- Agenda item

## Next steps

- [ ] Follow up
```

Anyone using this library can find the template from every project. Remove the marker and save to stop sharing it across projects.

To organize a template, open the original note and choose **Move note**. You can store it in a folder or subfolder in its project. It stays available across projects.

Choose **Templates** below **All notes** in the sidebar to browse templates from every project. Select a template to open the original for editing. Feder switches to its project if needed.

![Templates explorer listing notes from Research and Default project while an unsaved draft stays open](/assets/guide/templates-explorer.png)

To insert a copy in the current note, press **⌘T** (**Ctrl+T** on Windows or Linux), type `/template` at the start of a line and choose **Add template**, or run `> template`. Search by title or project. Use **↑** and **↓** to choose, then press **Return**.

![Add template picker showing the Agenda template from the Planning project](/assets/guide/templates.png)

Feder inserts the body without the template’s YAML front matter. In a blank note, each built-in **Implementation plan** or **Codebase exploration** adds `tags: ["status:draft"]` to the new note. In an existing note, keep your current tags and add the status yourself or use [the planning skill](mcp.md#plan-and-resume-work-with-feder).

Replace `status:draft` with `status:in-progress` when work starts and `status:done` when you save verified results. Track code changes in a separate Implementation plan.

Feder copies the body at the cursor. It replaces the selection or slash command and leaves the source note unchanged. Press **Esc** to cancel or **⌘Z** to undo.

## Reset a library

The library owner can choose **Help → Reset Library…** in the desktop app. This permanently deletes the entire connected library for everyone. Feder makes no backup. See [Reset a library permanently](settings.md#reset-a-library-permanently) before continuing.
