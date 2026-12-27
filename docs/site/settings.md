# Editor settings

Press **⌘,** or click the gear in the upper-right corner of the toolbar. Your preferences apply across projects.

## Switch note libraries

Open **Settings → Library**. Save any unfinished edits first.

- **Local (SQLite)** keeps your notes on this computer. You can export or restore the library here.
- **Cloud (PostgreSQL)** connects to a Feder backend. Enter the server URL, such as `https://notes.example.com`, and the access token provided by the server administrator. Keep PostgreSQL passwords on the server.

Choose **Save**. Feder checks cloud access before reloading. If the check fails, the current library stays open. To return to local notes, select **Local** and save, even when your server is offline.

Switching libraries does not copy or synchronize notes. Feder remembers a cloud token for the same server using the operating system keyring. If the keyring is unavailable, a new token lasts only for this session and Feder starts locally next time.

## Change the typeface

1. Select **Font**.
2. Choose a **Font family** such as Menlo and enter a **Font size**.
3. Select **Save**.

Open [split view](preview.md) to compare the two panes. The font settings affect the Markdown editor. The preview keeps its own typography.

## Change the theme

Choose **Theme**, select a theme and click **Save**. Use **Cancel** to keep your previous settings. You can also switch between light and dark mode using the sun or moon in the toolbar.

To customize both modes with one stylesheet, follow [Create your own theme](create-theme.md).

## Style individual parts of the workspace

To change just the preview headings or the spacing of your Markdown, use [Custom CSS](custom-css.md). If a stylesheet hides the controls, choose **View → Disable Custom CSS**.

## AI settings

Select **AI** to enable project chat and Writing Tools, choose a response language or turn on inline completion. See [AI tools](ai.md) to choose between on-device and cloud processing and learn which note text each tool uses.

## Vim editing

In **Settings → Shortcuts**, select **Vim mode** and save. This applies to the Markdown editor and is remembered across restarts. Press **i** to insert, **Escape** to return to normal mode, and **u** to undo in normal mode. Type **:w** then **Return** to use Feder’s Save action. You can also use **⌘S**. Clear **Vim mode** and save to return to standard editing without changing your document.
