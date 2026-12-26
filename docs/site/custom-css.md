# Custom CSS

Use a stylesheet to change how your workspace looks. The rules apply across projects on this device and leave the Markdown in your notes unchanged.

<a href="/assets/guide/example.css" download="example.css">Download Firefly, a Monokai-inspired theme (example.css)</a>

<a href="/assets/guide/classic-dark.css" download="classic-dark.css">Download Classic Dark (classic-dark.css)</a> to restore Feder’s previous dark workspace colors. Paste the file contents into **Settings → Custom CSS**, enable workspace styles and select **Save**. Light mode keeps its default colors.

Compare [the default dark theme](/assets/guide/monokai.png) with [Classic Dark](/assets/guide/classic-dark.png).

## Load a theme from GitHub

Open a public CSS file on GitHub and select **Raw**. Copy the address starting with `https://raw.githubusercontent.com/`. In **Settings → Custom CSS**, paste it into **GitHub Raw URL** and select **Load URL**.

Review the stylesheet and select **Save** to apply it. Feder keeps a local copy that works offline. Load the URL again to get updates. Only use themes you trust. The same 100,000-byte limit and CSS restrictions apply.

## Try a heading style

1. Open a note with a heading such as `# Saturday photo walk`. Choose **Side-by-side** so you can see the preview.
2. Press **⌘,** and select **Custom CSS**.
3. Paste the following rule into the stylesheet editor.

```css
.preview h1 {
  color: var(--accent);
  letter-spacing: 0.02em;
}
```

4. Check **Enable workspace styles** and select **Save**. The first-level heading in the preview now uses the theme’s accent color.

![Custom CSS settings with the preview heading rule and workspace styles enabled](/assets/guide/custom-css.png)

Want a coordinated look across the sidebar, editor and preview? [Create your own theme](create-theme.md) with a downloadable example for light and dark mode.

## How rules apply

Feder applies your rules inside the workspace. Use a selector such as `.sidebar` or `.preview` directly. A selector such as `body` or `:root` sits outside this area. Dialogs (including Settings and Open Note) and notification toasts are excluded from direct styling.

Use standard CSS properties for individual elements. Set a custom property (a name starting with `--`) to change several related elements together. Children inherit the value unless they define their own. The selectors below describe the current app and can change between releases.

For example, give the selected note a different background in each theme and make its title bold.

```css
.note-entry[aria-current='true'] {
  background-color: light-dark(#e2f3ef, #263f3c);
}

.note-entry[aria-current='true'] .truncate {
  font-weight: 700;
}
```

## Theme colors

Each property accepts a CSS color. Use `light-dark(light, dark)` to follow the theme. A single value applies in both modes. Set the property on each area you want to change.

```css
.sidebar,
.notes,
main {
  --accent: light-dark(#08624f, #76dfb9);
  --wash: color-mix(in srgb, var(--accent) 13%, transparent);
}
```

### Workspace and text

| Property           | Used for                                        | Light     | Dark      |
| ------------------ | ----------------------------------------------- | --------- | --------- |
| `--canvas`         | Workspace and editor backgrounds                | `#ffffff` | `#2c2a2e` |
| `--sidebar`        | Library background                              | `#f2f3f8` | `#252326` |
| `--surface`        | Controls and raised surfaces                    | `#ffffff` | `#3d3c40` |
| `--ink`            | Primary text and icons                          | `#22232e` | `#fcfcfa` |
| `--muted`          | Secondary text, dates and line numbers          | `#606477` | `#c8c5c9` |
| `--accent`         | Selected controls, focus rings and highlights   | `#5146c7` | `#ffd866` |
| `--on-accent`      | Text and icons on accent backgrounds            | `#ffffff` | `#252326` |
| `--link`           | Preview links                                   | `#5146c7` | `#dcbaff` |
| `--line`           | Dividers and borders                            | `#dfe1ea` | `#49464b` |
| `--panel`          | Note list and its header                        | `#fafafd` | `#29272b` |
| `--body-text`      | Sidebar buttons, note excerpts and preview text | `#393c4b` | `#fcfcfa` |
| `--danger`         | Errors, including diagram errors                | `#a51d35` | `#ff8da9` |
| `--syntax-keyword` | Code keywords, selector tags and literals       | `#7144a0` | `#ff7999` |
| `--syntax-string`  | Code strings and attributes                     | `#006b60` | `#ffd866` |
| `--syntax-number`  | Code numbers and built-ins                      | `#905000` | `#a99eec` |

In dark mode, `--editor-heading` controls Markdown headings (`#b3db82`) and `--editor-code` controls inline code (`#a99eec`) in the editor.

### Tags

Feder assigns each tag a color by name. Each cell lists the **light** then **dark** default. The text color also sets the sidebar dot.

| Color  | Fill                                         | Border                                         | Text                                         |
| ------ | -------------------------------------------- | ---------------------------------------------- | -------------------------------------------- |
| Rose   | `--tag-rose-fill`<br>`#fce9ef` / `#492e38`   | `--tag-rose-border`<br>`#c67892` / `#bd6e89`   | `--tag-rose-text`<br>`#8b294d` / `#ffb3cb`   |
| Amber  | `--tag-amber-fill`<br>`#fff1cf` / `#443b29`  | `--tag-amber-border`<br>`#b18a32` / `#a68a48`  | `--tag-amber-text`<br>`#755400` / `#ffda85`  |
| Teal   | `--tag-teal-fill`<br>`#e2f3ef` / `#263f3c`   | `--tag-teal-border`<br>`#559b8e` / `#599b91`   | `--tag-teal-text`<br>`#155e53` / `#9de1d6`   |
| Blue   | `--tag-blue-fill`<br>`#e7f0fc` / `#293b50`   | `--tag-blue-border`<br>`#6c93c1` / `#6c93bd`   | `--tag-blue-text`<br>`#254f85` / `#b4d7ff`   |
| Violet | `--tag-violet-fill`<br>`#f0e9fb` / `#3b3051` | `--tag-violet-border`<br>`#9c7abd` / `#9a7dbd` | `--tag-violet-text`<br>`#634087` / `#d8bfff` |
| Orange | `--tag-orange-fill`<br>`#ffebdc` / `#493428` | `--tag-orange-border`<br>`#bf8454` / `#b47e50` | `--tag-orange-text`<br>`#854518` / `#ffca9b` |

On each `app-tag-pill`, `--pill-fill`, `--pill-border` and `--pill-text` refer to the matching palette entries. The workspace sets the border color to transparent. Set `border-color` to show the border.

```css
app-tag-pill[data-color='teal'] {
  --pill-fill: light-dark(#d5f5ee, #163c37);
  border-color: var(--pill-border);
}
```

## Other custom properties

### Highlights and borders

Feder calculates these defaults at the document root. When you change a base color inside a pane, redefine its dependent property there too.

| Property  | Value                                    | Default                                              |
| --------- | ---------------------------------------- | ---------------------------------------------------- |
| `--wash`  | Selected note and sidebar backgrounds    | `color-mix(in srgb, var(--accent) 13%, transparent)` |
| `--hover` | Hover and active editor line backgrounds | `color-mix(in srgb, var(--ink) 6%, transparent)`     |
| `--edge`  | Full border, including width and style   | `1px solid var(--line)`                              |

### Sizes and fonts

| Property               | Where to set it        | Value and default                                                                                                      |
| ---------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `--font-sans`          | `main` or any pane     | `Inter, system-ui, sans-serif`. Use `font-family: var(--font-sans)` to apply it.                                       |
| `--folder-preferred`   | `.navigation-pane`     | Preferred library width. Falls back to `clamp(185px, 15vw, 235px)`.                                                    |
| `--note-preferred`     | `.navigation-pane`     | Preferred note list width. Falls back to `clamp(225px, 18vw, 300px)`.                                                  |
| `--folder-size`        | `.folders`             | Library width. Defaults to the preferred width capped at 22% of the window width, with the cap limited to 175–310px.   |
| `--note-size`          | `.notes`               | Note list width. Defaults to the preferred width capped at 25% of the window width, with the cap limited to 195–370px. |
| `--toolbar-start`      | `app-toolbar`          | Left margin for the toolbar’s first group. Fallback is `0.5rem`.                                                       |
| `--editor-font-family` | `.source .cm-scroller` | Font family list. Inherits the editor font from Settings.                                                              |
| `--editor-font-size`   | `.source .cm-editor`   | Font size, such as `16px`. Inherits the pixel size from Settings.                                                      |

Dragging a pane handle sets the preferred width inline. Settings also sets both font properties inline on `.source`. Use the child selectors above to override the editor font. Setting a fixed pane size can prevent dragging from changing its visible width.

## Selector reference

### Library and note list

| Selector                                                                | Target                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| `.navigation-pane`, `app-pane-handle`                                   | Each navigation column and its resize handle                 |
| `.folders`, `.sidebar`, `.sidebar-content`                              | Library container, sidebar and scrolling area                |
| `.project-name`, `.nb-logo`                                             | Project button and its icon                                  |
| `.sidebar button`, `.sidebar small`, `.sidebar kbd`                     | Navigation actions, counts and keyboard shortcuts            |
| `.sidebar button[aria-pressed='true']`, `.sidebar button.drop`          | Current section or filter, and folder under a dragged note   |
| `.nb-heading`, `#common-tags-heading`, `.tag-dot`, `.nb-settings`       | Section headings, Tags heading, tag dots and Settings button |
| `.notes`, `.explorer-panel`                                             | Note list container and scrolling panel                      |
| `.notes header`, `.notes header h2`, `.notes header button`             | List header, title and actions                               |
| `#explorer-sort`, `#explorer-tag-search`                                | Sort options and filter field                                |
| `.note-entry`, `.note-entry[aria-current='true']`                       | Any note row and the open note’s row                         |
| `.note-entry .truncate`, `.note-entry .excerpt`, `.note-entry .text-xs` | Note title, excerpt and date                                 |
| `app-tag-pill`, `app-tag-pill::before`                                  | Tags in the list and note header, and the leading hash mark  |

### Toolbar, note header and footer

| Selector                                                                                     | Target                                             |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `main`, `app-toolbar`, `app-toolbar button`                                                  | Main column, toolbar and actions                   |
| `.tool-start`, `.crumb`, `.quick-settings`                                                   | Leading controls, breadcrumb and settings controls |
| `app-view-switcher button[aria-pressed='true']`                                              | Selected editor or preview layout                  |
| `.preview-zoom`, `.zoom-value`                                                               | Preview zoom controls and percentage button        |
| `.note-header`, `.note-header h2`, `.note-header .nb-icon`                                   | Current note header, title and action buttons      |
| `.nb-icon[aria-pressed='true']`, `svg.nb`                                                    | Active icon buttons and workspace icons            |
| `app-footer footer`, `app-footer [aria-live]`                                                | Status bar and save status                         |
| `app-footer span:nth-child(3)`, `app-footer span:nth-child(4)`, `app-footer span:last-child` | Cursor position, word count and Markdown label     |

Use `:hover`, `:focus-visible` and `:disabled` for control states. Keep keyboard focus visible. To style one action, use its accessible label, for example `.note-header button[aria-label='Favorite']`.

### Markdown editor

| Selector                                                                                               | Target                                                          |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `app-editor`, `.source`, `.reading`                                                                    | Editing area, Markdown pane and preview pane                    |
| `.source::before`, `.reading::before`                                                                  | Markdown and Preview labels                                     |
| `.preview`                                                                                             | Rendered article, including its padding and line spacing        |
| `app-editor [role='separator']`                                                                        | Divider in Side-by-side view                                    |
| `.source .cm-editor`, `.source .cm-editor.cm-focused`                                                  | CodeMirror editor and its focused state                         |
| `.source .cm-scroller`, `.source .cm-content`, `.source .cm-line`                                      | Scroll area, editable text and individual lines                 |
| `.source .cm-gutters`, `.source .cm-lineNumbers .cm-gutterElement`                                     | Gutter area and line numbers                                    |
| `.source .cm-activeLine`, `.source .cm-activeLineGutter`                                               | Current line and matching gutter                                |
| `.source .cm-cursor`, `.source .cm-selectionBackground`                                                | Caret and selection highlight                                   |
| `.source .cm-tooltip`, `.source .selection-tools`, `.selection-tools button`, `.selection-tools small` | Popups, selection toolbar, actions and hints                    |
| `.cm-insert-hint`, `.cm-slash-placeholder`, `.slash-menu`, `.slash-icon`, `.cm-completionMatchedText`  | Insert hint, slash prompt, command menu, icons and matched text |
| `.slash-menu li`, `.slash-menu li[aria-selected]`, `.slash-menu completion-section`                    | Commands, highlighted command and group titles                  |

### Rendered Markdown

Put `.preview` and a space before each selector in this table to limit the rule to the article. For example, use `.preview th, .preview td` for all table cells.

| Selector inside `.preview`                                              | Target                                                  |
| ----------------------------------------------------------------------- | ------------------------------------------------------- |
| `h1` through `h6`, `p`, `hr`                                            | Heading levels, paragraphs and horizontal rules         |
| `a`, `strong`, `em`, `del`, `blockquote`                                | Links, bold, emphasis, strikethrough and quotes         |
| `ul`, `ol`, `li`, `li::marker`                                          | Bulleted lists, numbered lists, items and markers       |
| `input[type='checkbox']`, `input:checked`, `input:checked::after`       | Task boxes, completed tasks and check marks             |
| `table`, `thead`, `tbody`, `tr`, `th`, `td`                             | Tables, header and body groups, rows and cells          |
| `img`, `details`, `summary`                                             | Images, expandable sections and their captions          |
| `:not(pre) > code`, `pre`, `pre.code-block code`                        | Inline code, preformatted blocks and code within blocks |
| `pre.front-matter`, `.front-matter::before`, `.front-matter .hljs-attr` | Metadata block, label and keys                          |
| `.hljs-comment`, `.hljs-quote`                                          | Highlighted comments and quotes                         |
| `.hljs-keyword`, `.hljs-selector-tag`, `.hljs-literal`                  | Keywords, selector tags and literals                    |
| `.hljs-string`, `.hljs-attr`, `.hljs-number`, `.hljs-built_in`          | Strings, attributes, numbers and built-ins              |
| `.mermaid-diagram`, `.mermaid-diagram svg`, `.mermaid-error`            | Diagram container, drawing and error message            |

## File and syntax limits

- **Load CSS** reads a local `.css` file up to 100,000 bytes. **Save** stores the stylesheet. **Save a copy** exports it.
- An enabled stylesheet must contain at least one valid rule with a declaration. The editor limit is 100,000 UTF-16 code units.
- Use flat rules. Feder rejects nested rules, at-rules such as `@import` and `@media`, and backslash escapes. It also rejects literal `@` and backslash characters in strings.
- Resource functions are blocked, including `url()`, `image()`, `image-set()`, `src()`, `paint()` and `cross-fade()`. Choose fonts installed on your device.

## Recover from a broken style

If a rule hides the controls or makes text unreadable, choose **View → Disable Custom CSS** from the application menu. This works even when the workspace is hidden. Your saved stylesheet stays available for editing.

Reopen **Settings → Custom CSS**, correct the rule and enable workspace styles again. If you only need a different font size or theme, try [Editor settings](settings.md) first.
