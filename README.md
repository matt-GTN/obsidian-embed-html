# HTML Embed

Obsidian plugin for embedding static HTML files from the current vault using normal Obsidian embed syntax:

```md
![[file.html]]
```

The plugin replaces rendered HTML file embeds with a read-only iframe preview. The iframe is scaled down as needed so the full HTML page is visible inside Obsidian without internal iframe scrolling.

## Development

```bash
bun install
bun run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into an Obsidian vault plugin folder such as:

```text
<vault>/.obsidian/plugins/html-embed/
```
