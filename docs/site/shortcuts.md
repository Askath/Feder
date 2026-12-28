# Keyboard shortcuts

On Mac, **⌘** means Command, **⌥** means Option and **⇧** means Shift. Some screenshots show Ctrl shortcuts from Linux. Use the Mac keys below when following along. Click in the editor before using editing commands.

## Notes and views

| Keys   | Action                                                         |
| ------ | -------------------------------------------------------------- |
| ⌘⇧N    | Create a new project                                           |
| ⌘N     | Start a new note                                               |
| ⌘K     | Open the [command picker](commands.md)                         |
| ⌘,     | Open Settings                                                  |
| ⌘O     | Find a saved note in this project                              |
| ⌘S     | [Save](saving.md) from the editor or preview                   |
| ⌘P     | Show editor and preview side by side                           |
| ⌘E     | Toggle editor and preview, or return to editor from split view |
| ↑ or ↓ | Select a result in Open Note                                   |
| Return | Open the selected result                                       |
| Esc    | Close Open Note                                                |

## Editing

| Keys      | Action                                                   |
| --------- | -------------------------------------------------------- |
| /         | Show commands at the start of an empty line              |
| ⌘T        | [Add a template](commands.md#reuse-a-note-as-a-template) |
| ⌘⇧F       | Open the [formatting popup](markdown.md)                 |
| 1–6       | Apply a format after pressing ⌘⇧F                        |
| ⌘1–6      | Format the selection directly                            |
| Esc       | Dismiss formatting and keep the selection                |
| ⌘F        | Search the current note                                  |
| ⌘G or ⇧⌘G | Find the next or previous match                          |
| ⌘D        | Select the next occurrence                               |
| ⌥↑ or ⌥↓  | Move the current line                                    |
| ⌘Z or ⇧⌘Z | Undo or redo                                             |

## AI tools

[Enable AI in Settings](ai.md#ai-tools-choose-a-provider) to use these shortcuts.

| Keys | Action                                                                           |
| ---- | -------------------------------------------------------------------------------- |
| ⌘⇧A  | [Ask this project](ai.md#ai-tools-ask-this-project)                              |
| ⌘⇧J  | Open [Writing Tools](ai.md#ai-tools-revise-selected-text) for selected text      |
| Tab  | Accept the visible [inline suggestion](ai.md#ai-tools-complete-text-as-you-type) |
| Esc  | Dismiss a suggestion or close the AI dialog                                      |

## Resize panels

Press **Tab** to focus a divider. Use **←** and **→** to move it, or **Home** and **End** to reach its limits. The [workspace guide](workspace.md) explains how to show hidden panels.

## Which shortcut wins?

No Feder bindings were retired in this update. The Settings list now includes **⌘T** and **⌘E**. **⌘K** opens commands, **⌘T** opens templates from the editor, and **⌘⇧F** opens formatting. Press Escape to return from a picker before changing views. **⌘E** returns from split view to the editor. **⌘P** opens split view.

On Linux and Windows use Ctrl in place of Command, except for direct selection formatting, which uses **Alt+1–6**. Feder handles its application shortcuts before CodeMirror and Vim. For example, Ctrl+P opens split view even with Vim enabled. In Vim normal mode, use **:w** then **Enter** to save. With the formatting popup open, use plain **1–6** to choose a format.

The native File menu and the application both route **⌘O** to Open Note. Native Edit menu commands such as Copy still act on the focused field. Shortcuts that require editor focus leave dialog fields alone.
