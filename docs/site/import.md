# Import Markdown

Choose **File → Import Markdown** to bring a file into your connected library. In an empty project you can also select **Import Markdown** directly in the note list.

1. Select a `.md` or `.markdown` file in the file picker. You can also Control-click a `.md` file in Finder and choose **Open With → Feder**.
2. In **Import Markdown**, check the **Project** list. Feder remembers your last destination.
3. Select **Import**. If the current note has unsaved edits, save them before continuing.
4. Check the imported note in the editor. Press **⌘P** to compare the source and preview.

The import creates a separate note. Saving changes in Feder leaves the original file alone. Importing the same file again creates another copy.

To put the note in a folder, use [Move Note](projects.md). To find a previously imported note, press **⌘O** and [search the project](search.md).

## Open from Terminal

On macOS, use `open -a Feder "$HOME/Documents/Trip notes.md"` whether Feder is running or closed. To launch the executable directly, run:

```sh
/Applications/Feder.app/Contents/MacOS/Feder "Trip notes.md"
```

Relative paths use your shell's current folder. Quote spaces. Feder queues each Markdown file for the same confirmation as Finder. Cancel to leave the editor unchanged. If a file cannot be read, the editor keeps your previous document.

## Work without importing

Select **Open temporarily** to review or edit the file outside the library. **Save to disk** (⌘S) asks for a destination every time. Choose the original file to replace it or choose a new name to preserve it. **Import into library** saves the current editor contents as a new note in your active project. After import, ⌘S updates that library note. Temporary documents do not appear in search or the explorer.
