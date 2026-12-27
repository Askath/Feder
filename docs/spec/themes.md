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

## Shared Raven layout

Raven is the design system for every theme. The Raven and Notebooks palettes supply colors,
including CodeMirror syntax colors. Keep the same component classes, geometry, typography
and motion when the palette changes. The UI uses DM Sans and Cormorant Garamond. The editor
keeps its own font preference and defaults to JetBrains Mono.

`src/styles.css` imports the materials from `@askath/raven/theme.css`. The workspace,
editor and dialogs use them in `raven-workspace.css`, `raven-editor.css` and
`raven-dialogs.css`. Keep the library and note list frosted, the toolbar and dialogs
glassy, and the editor and preview solid. Use the shared material variables so reduced
transparency and forced colors can disable blur and restore solid fills.

## Adding a palette

The bridge in `src/app/themes/raven.css` connects the package’s color tokens with Feder’s
variables such as `--canvas`, `--ink` and `--accent`. The Notebooks colors come from
`monokai-pro.css` and `paper-light.css`.

1. Register a dark and a light entry with the same palette in `src/app/themes/themes.ts`.
   Give each a unique ID, a label, a dark flag and a CodeMirror extension. Settings lists
   registered entries automatically.
2. Import the palette CSS in `src/styles.css`. Scope only color overrides to the root palette.
   Set light and dark values for the workspace, shared controls and theme preview cards.
3. Check the editor, Markdown preview, dialogs and six tag families in each mode. Tag names
   select rose, amber, teal, blue, violet or orange through a stable hash. Keep text and
   fill pairs at WCAG AA contrast and verify keyboard focus.
4. Save the palette, toggle modes and reopen Settings. Verify that the draft and font settings
   survive. Compare the same workspace across themes in Electron, including pane bounds,
   dividers, toolbar position and dialog geometry. Run the theme and axe checks in `e2e/layout/settings/`.
