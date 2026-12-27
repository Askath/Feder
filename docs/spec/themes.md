# Application themes

## Saved preferences and rendered colors

SQLite stores the theme ID. The root element exposes the palette and the mode independently.
The toolbar changes the mode within the current palette. The same dark flag selects Mermaid’s
rendering mode.

| Settings label  | Saved ID      | Root `data-palette` | Root `data-theme` |
| --------------- | ------------- | ------------------- | ----------------- |
| Notebooks Dark  | `dark`        | `notebooks`         | `dark`            |
| Notebooks Light | `light`       | `notebooks`         | `light`           |
| Raven Dark      | `raven-dark`  | `raven`             | `dark`            |
| Raven Light     | `raven-light` | `raven`             | `light`           |

Keep the original Notebooks IDs for existing settings. Missing or unknown IDs resolve to the
first registry entry, Notebooks Dark. Theme cards use the saved ID in their own `data-theme`
attribute so they can preview all four choices at once.

## Styling a palette

`src/styles.css` imports the Raven package and the mode defaults from `monokai-pro.css` and
`paper-light.css`. The bridge in `src/app/themes/raven.css` maps Raven tokens to workspace
variables such as `--canvas`, `--ink` and `--accent`. It also adapts shared Raven controls to
the Notebooks palette. The Raven UI uses DM Sans and Cormorant Garamond. The editor keeps its
own font preference and defaults to JetBrains Mono.

Raven 0.3.0 provides solid, frosted and glass materials through `@askath/raven/theme.css`. The workspace, editor and dialogs
consume them in `raven-workspace.css`, `raven-editor.css` and `raven-dialogs.css`. Use the shared
variables so reduced transparency and forced colors can disable blur and restore solid fills.
The Electron Settings tests cover both modes, pane resizing and reduced transparency.

1. Register a dark and a light entry with the same palette in `src/app/themes/themes.ts`.
   Give each a unique ID, a label, a dark flag and a CodeMirror extension. Settings lists
   registered entries automatically.
2. Import the palette CSS in `src/styles.css`. Scope workspace overrides to the root palette,
   use the mode for light and dark values, and style the corresponding preview cards.
3. Check the editor, Markdown preview, dialogs and six tag families in each mode. Tag names
   select rose, amber, teal, blue, violet or orange through a stable hash. Keep text and
   fill pairs at WCAG AA contrast and verify keyboard focus.
4. Save the palette, toggle modes and reopen Settings. Verify that the draft and font settings
   survive. See `e2e/layout/settings/settings.spec.ts` for the Electron and axe checks.
