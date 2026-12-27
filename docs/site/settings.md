# Editor settings

Press **⌘,** or click the gear in the upper-right corner of the toolbar. Your preferences apply across projects.

## Switch note libraries

Open **Settings → Library**. Save any unfinished edits first.

- **Local (SQLite)** keeps your notes on this computer. You can export or restore the library here.
- **Cloud (PostgreSQL)** connects to a Feder backend. Enter the server URL, such as `https://notes.example.com`, and the access token provided by the server administrator. Keep PostgreSQL passwords on the server.

Choose **Save**. Feder checks cloud access before reloading. If the check fails, the current library stays open. To return to local notes, select **Local** and save, even when your server is offline.

Switching libraries does not copy or synchronize notes. Feder remembers a cloud token for the same server using the operating system keyring. If the keyring is unavailable, a new token lasts only for this session and Feder starts locally next time.

## Restore a local backup

In **Settings → Library**, select **Restore library** and choose the folder that
contains `notes.sqlite` and its attachments. Use only backups you trust. Restoring
replaces all local projects. Pause edits in other clients first. If the library
changes during recovery, Feder stops so you can review those changes and retry.

Feder checks the source before saving a safety copy in **File → Open Database Folder**.
If the live library is missing attachments, the copy contains the database, all
available attachments and a `missing-attachments.json` list of missing file IDs.
**Cancel** keeps the live library unchanged. Choose **Restore anyway** only if you
accept that this copy cannot fully undo the restore. To use an incomplete copy
later, recover each listed file into its `attachments` folder under its original ID.
Regular **Export library** requires every attachment.

After recovery, reopen notes in other clients before editing. The restored Markdown
and its saved history keep their contents. The current revision advances so an old
draft cannot overwrite the restored note without review.

## Change the typeface

1. Select **Font**.
2. Choose a **Font family** such as Menlo and enter a **Font size**.
3. Select **Save**.

Open [split view](preview.md) to compare the two panes. The font settings affect the Markdown editor. The preview keeps its own typography.

## Change the theme

1. Open **Settings → Theme**.
2. Select a card to choose a palette and its starting mode.
3. Select **Save** to apply it across projects, or **Cancel** to keep your current choice.

| Palette   | Light                              | Dark                                    |
| --------- | ---------------------------------- | --------------------------------------- |
| Raven     | Warm off-white with violet accents | Charcoal with soft lavender accents     |
| Notebooks | White with indigo accents          | Warm gray with yellow accents (default) |

All four themes use Raven’s Liquid Glass layout. Switching themes changes the workspace and syntax colors while keeping the same fonts, spacing and controls. The library and note list share a frosted panel, the toolbar and dialogs use translucent glass, and the editor and preview share a solid surface.

If your system reports reduced transparency or forced colors, Feder removes the blur and uses opaque panels. This works in both palettes and both modes.

The toolbar’s sun or moon switches modes within the same palette. For example, if you save **Raven Light**, switching to dark mode gives you **Raven Dark**. You can also press **⌘K** and search for `theme` in the [command picker](commands.md).

Switching themes keeps your unsaved text and editor font settings. If a custom stylesheet overrides the colors, choose **View → Disable Custom CSS** to see the built-in palette.

To customize both modes with one stylesheet, follow [Create your own theme](create-theme.md).

## Style individual parts of the workspace

To change just the preview headings or the spacing of your Markdown, use [Custom CSS](custom-css.md). If a stylesheet hides the controls, choose **View → Disable Custom CSS**.

## AI settings

Select **AI** to enable project chat and Writing Tools, choose a response language or turn on inline completion. See [AI tools](ai.md) to choose between on-device and cloud processing and learn which note text each tool uses.

## Vim editing

In **Settings → Shortcuts**, select **Vim mode** and save. This applies to the Markdown editor and is remembered across restarts. Press **i** to insert, **Escape** to return to normal mode, and **u** to undo in normal mode. Type **:w** then **Return** to use Feder’s Save action. You can also use **⌘S**. Clear **Vim mode** and save to return to standard editing without changing your document.
