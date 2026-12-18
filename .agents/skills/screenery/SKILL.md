---
name: screenery
description: "Find and adapt Screenery website templates, dashboards, app screens, UI components, animations, page sections, SVG graphics and backgrounds. Use for new pages or for adding a specific interaction or visual to an existing project. Retrieves plain HTML, CSS and JavaScript through MCP, the CLI or the public library."
---

# Screenery

Choose the smallest example that fits the request. For a control, effect, section or illustration, start with the element workflow. For a full website, dashboard or app screen, use the template workflow. Reuse a local copy when available.

## Add an element

1. Search [elements.md](elements.md) by name or group, or query the live library. The collections are `components`, `animations`, `sections`, `graphics` and `backgrounds`. Use the live index when a recent addition is missing from the bundled list.
2. Inspect a match and retrieve its source through one of the options below. Include the collection in CLI commands for shared slugs such as `accordion` and `typewriter`. An unqualified `info` or `add` prefers a full template.
3. Keep the scoped styles, outer sizing wrapper and markup together. Keep any script immediately after the wrapper because it locates its example through `document.currentScript`. For frameworks, move setup into a mount hook with a component ref, clean up timers and listeners on unmount, and preserve keyboard and reduced-motion behavior.
4. Adapt content and colours to the surrounding UI. Connect sample data and actions to the project where appropriate. Test the interaction at desktop and phone widths, including keyboard navigation. Report any demo-only behavior that remains.

### MCP

Connect to `https://screeneryui.com/mcp`. Call `search_elements` with `{"kind":"components","q":"sample tray"}`, then `get_element` with `{"slug":"sample-tray"}`. Read `source` for the snippet and `url` for the live preview. Search accepts `limit` and `offset`.

### CLI

```bash
npx github:gorgekara/screenery-skill search "sample tray" --kind=components
npx github:gorgekara/screenery-skill info sample-tray
npx github:gorgekara/screenery-skill add sample-tray --kind=components --stdout
```

Use `--stdout` to inspect or embed the raw snippet. To save files, replace `--stdout` with an unused destination directory. Open `index.html` for a standalone preview and integrate `snippet.html` into the project. For graphics, use the exported `<slug>.svg` when only the image is needed.

### Direct download

Without MCP or the CLI, search `https://screeneryui.com/assets/elements/index.json`. Fetch `https://screeneryui.com/assets/elements/<kind>.json` and read the value keyed by the exact slug. The live preview page includes gallery navigation, so extract the snippet from the JSON.

## 1. Find a full template

Search [catalogue.md](catalogue.md) for relevant businesses, screens or preview parameters. For up-to-date choices use `search_templates` and `get_template`.

| What | Where |
| --- | --- |
| Remote MCP server (Streamable HTTP) | `https://screeneryui.com/mcp` (`list_categories`, `search_templates`, `get_template`, `get_random_template`) |
| Search & discovery REST API | `https://screeneryui.com/api/templates?q=...&kind=...&tone=...`, `/api/categories`, `/api/random` |
| Zero-dependency CLI | `npx github:gorgekara/screenery-skill add <slug> [dir]` |
| Complete template archive (badge already removed) | `https://screeneryui.com/dl/<slug>.zip` |
| One file | `https://screeneryui.com/templates/<slug>/index.html` (also `style.css`, `script.js`, `meta.json`) |
| The catalogue as JSON | `https://screeneryui.com/registry.json` |
| Compact / full text index | `https://screeneryui.com/llms.txt` and `https://screeneryui.com/llms-full.txt` |

## 2. Pick one

Match the kind of business or screen first, then the mood. Tell the user which template you picked and why in one or two sentences, and name one alternative. If the user's brand clearly conflicts with a world (a law firm and a punk poster), say so and offer the closest quieter template. Do not blend two templates into one page.

## 3. Copy it

Download and unzip the complete template folder (photos included, badge already removed) into the user's project:

```bash
curl -sL https://screeneryui.com/dl/<slug>.zip -o <slug>.zip && unzip -q <slug>.zip -d <target-folder> && rm <slug>.zip
```

Without `unzip`, fetch `index.html`, `style.css`, `script.js` and each file under `assets/` from `https://screeneryui.com/templates/<slug>/` (exact file paths are listed in `registry.json`).

Read all three files before you change anything. Each opens with a comment that names the template and summarises its structure. That comment is your map.

## 4. Remove the badge

Delete this line, the last element of `<body>` in `index.html`:

```html
<script src="../../shared/badge.js" defer></script>
```

Nothing else in the template refers to it. Delete `meta.json` too: it only describes the template to the catalogue.

## 5. Adapt without flattening

The design of a template is its composition: the layout, the type scale, the palette and the one signature interaction. Keep all four.

Keep:

- The `:root` block at the top of `style.css`. Every colour, typeface, space and radius is a custom property there. Change values, keep names.
- Every class name, the section order and the grid.
- The typefaces, unless the user gives you brand fonts. Then replace the Google Fonts `<link>` and the `--sans`, `--serif` or `--mono` value together.
- Every state: validation, loading, error, success, empty, open and closed. Connect them to real conditions; do not delete them.
- Keyboard access, focus return, Escape on overlays and the `prefers-reduced-motion` rules.

Replace:

- All copy. Brands, people, quotes, prices and figures in the templates are fictional. None of it should survive.
- Photos in `assets/`, keeping correct `width` and `height` attributes.
- Demo data at the top of `script.js` with the user's data, in the same shape the render functions read.
- `<title>`, the meta description, `theme-color` and the inline SVG favicon.

Do not:

- Rebuild sections as rows of identical cards, add eyebrow labels above headings, add gradients, or swap the type for a system font.
- Convert the CSS to Tailwind or a component library unless the user asks for that.
- Invent customers, testimonials, logos, metrics or prices. Where a fact is missing, leave a marked placeholder and list it for the user.
- Remove a section just because it is hard to fill. Remove it only when the user has nothing true to put there, and say that you did.

### Frameworks

The markup and CSS port directly: move the contents of `<body>` into a component, keep class names, import `style.css` once and globally. `script.js` is written against the DOM. For a page-level screen, wrap it in a function and call it once after mount. For a screen that shares state with an app, move its state object into the framework's state and turn each render function into a component. Templates that use Three.js (pinned `three@0.170.0`) or GSAP load them from a CDN with an import map or script tag; in a bundler install the matching package instead.

### Preview states

Many templates read URL parameters so you can open a state directly while you check your work. They are listed per template in `catalogue.md`. These hooks fill the page with sample data: remove them, or keep them out of production, once the page is wired to real data.

## 6. Check the result

Serve the folder with any static server and open the page at 1440, 768 and 390 pixels wide. At each width confirm:

1. No horizontal scroll.
2. No console errors and no failed requests.
3. Nothing left of the template's fictional brand. Search the files for its name and for `.example` addresses.
4. No `badge.js` script tag.
5. Every form state is reachable: empty submit, invalid input, failure, success.
6. Every menu, drawer and dialog opens and closes with the keyboard, and focus returns.
7. Text contrast still passes after any colour change: 4.5:1 for body text, 3:1 for large text.
8. The phone layout is still a designed composition, not a squeezed desktop.

If you have a browser tool, take a screenshot at each width and look at it. If the project includes `scripts/inspect.mjs`, it runs the mechanical checks at 1440, 1024, 768 and 390 and writes `assets/report.json`.

Finish by telling the user which template you used, what you replaced, what you removed and why, which placeholders need their input, and anything you could not verify.
