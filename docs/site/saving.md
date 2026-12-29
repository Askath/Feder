# Saving and recovery

Press **⌘S** to save, even when you’re reading in **Preview only**. Give a new note a title the first time you save it. Later saves update the same note. Check the bottom of the window for **Saved to server**.

## Before leaving a draft

If you open another note, start a new one or switch projects with unsaved edits, Feder asks what to do.

- **Save** keeps your changes before continuing.
- **Discard** abandons the unsaved edits and continues.
- **Cancel** stays on the draft so you can keep writing.

If you type while a save is finishing, the latest edits can still be marked **Unsaved changes**. Press **⌘S** again to save them.

## When two versions exist

A **Save conflict** means the stored note changed after you opened it. If you want to compare the versions, choose **Save a copy**.

![Save conflict dialog offering Save a copy, Reopen saved version and Cancel](/assets/guide/updated-conflict.png)

| Choice                   | What happens                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------- |
| **Save a copy**          | Keeps the stored note and saves your draft as a new note with `(copy)` after its title. |
| **Reopen saved version** | Discards your local edits and opens the stored version.                                 |
| **Cancel** or **Esc**    | Leaves your edits in the editor without saving them.                                    |

After saving a copy, press **⌘O** and search for the original title to find both notes. Open each one to decide which changes to keep.

## If saving fails

Keep the draft open. Dismiss the error and try **⌘S** again. If the error persists, copy the Markdown into a separate local file before closing the app or discarding changes.

## Automatic saving

Once a note is in the library, Feder saves edits after 800 milliseconds of inactivity. Press **⌘S** to save immediately. Wait for **Saved to server** before closing. If you see a save error or conflict, keep the note open and resolve it before leaving. New drafts and temporary Markdown files require an explicit save.
