# Inline copy editing that reaches source through a coding agent: prior art

Researched on 12 December 2026.

**The idea being checked.** A tool for developers who build with coding agents (Claude Code, Codex, Cursor and similar) and rarely open an IDE. It opens the locally running site or app in a browser surface and makes every piece of visible text editable in place: click a headline, paragraph or button label and retype it on the page. Edits pile up as a batch. A floating button sends the batch to a coding agent, which finds the right source files and changes them. The focus is copy, not layout or styling. Selecting, circling and annotating elements for an agent already exists (for example in the embedded browsers of agent managers); the new part would be direct text editing whose result goes back to source through an agent.

**How to read this file.**

- Every claim carries a link to the product's own docs, changelog, store listing, npm package or repository.
- "Unverified" marks a point those sources did not settle.
- Paragraphs that start with "Inference" are this document's own reading, not something a source says.
- Pages were read through an automated fetch tool that extracts and summarises. Quotes are short and were taken from that output, so check a quote at its link before repeating it in public.
- Dates such as "last commit" come from each repository's public commit feed, and versions from the npm registry or the Chrome Web Store listing, all read on the research date.

## 1. Verdict

The idea already exists, and 2026 is the year it appeared. It exists in three forms.

1. **One major agent product ships it.** Design Mode in Cursor (renamed Grok Build during 2026) documents "Double-click a text element to edit its text on the page" and "Text edits always wait for Send", with a batch switch that sends every pending note in one click ([docs](https://docs.grok.com/build/agents-window/agent/design-mode)). It works only in that product's own browser and with its own agent.
2. **A crowd of small tools does it for any page and any agent.** At least a dozen small browser extensions and scripts let you retype text on the rendered page, collect the edits and hand them to Claude Code, Codex or Cursor. Every one whose first publication date could be read dates from 2026, the earliest from March. Most hand over a clipboard prompt with old text and new text ([Agent Markup](https://github.com/risonsimon/agent-markup), [Reword](https://github.com/Consultran/reword), [Nota](https://github.com/mitchnick/nota), [Handoff](https://growthexperts.co/handoff), [EditCopy](https://editcopy.dev/), [Overwrite](https://chromewebstore.google.com/detail/overwrite/cpdicamgpabnlpkhhmggkbmclgkbaoom)). A few hand over through MCP ([Design Mode extension](https://designmode.app/), [Groma](https://github.com/franco-dias/groma), [browser-review-mcp](https://github.com/andor00/browser-review-mcp), [Onlay](https://github.com/malhashemi/onlay)). All look tiny: the six with Chrome Web Store listings read on the research date show between 3 and 25 users each, and the most-starred repository among them, the Design Mode extension, has 93 stars.
3. **Hosted app builders do it inside their platforms.** Lovable ("Edit text inline", June 2026) and Bolt (Visual Edits, September 2026) both offer retype in place, a batch, and a send to their agent ([Lovable](https://docs.lovable.dev/features/preview-toolbar), [Bolt](https://support.bolt.new/building/visual-edits)).

A fourth group solves a neighbouring problem: the tool writes the text edit into source itself, with no agent, on a local project ([midcode](https://midcode.app/), [JSXcanvas](https://jsxcanvas.vercel.app/), [FluxEdit](https://github.com/Dinesh2112/flux-edit), [Vibe Visual Editor](https://github.com/andreykats/vscode-visual-editor), [Dyad](https://github.com/dyad-sh/dyad)).

The closest single thing is Cursor/Grok Build Design Mode if its agent and window are acceptable. For "the agent I already use on any local project", the closest are Agent Markup, Reword and Nota (clipboard) and the Design Mode extension, Groma and Onlay (MCP). An open pull request to Omnigent, an open-source agent app, proposes exactly this loop inside an embedded browser pane with a "Send to agent" button ([PR #14941](https://github.com/omnigent-ai/omnigent/pull/14941), opened 24 November 2026, not merged on the research date).

What is left is narrow and is described in section 5: nobody ships this loop, vendor-neutral, inside the browser of an agent workspace, and nobody tells the agent what kind of text each edit is (a literal, a translation key, CMS content, computed text).

## 2. Comparison tables

Tools are ordered by closeness to the idea. "Own agent" means an agent the developer already runs, such as Claude Code or Codex.

### 2.1 Retype text on the page, then hand the edits to an agent

| Tool | Retype in place | Any local project, own agent | How the edit reaches source | How text is mapped to source | Text that is not a literal | Batch | Licence, price | Last seen alive |
|---|---|---|---|---|---|---|---|---|
| [Cursor / Grok Build Design Mode](https://docs.grok.com/build/agents-window/agent/design-mode) | Yes. Double-click a text element, Enter saves, Esc reverts | No. Its own Agents Window browser and its own agent | Prompt to its agent | Element descriptors plus component name and component stack in React, Vue and Svelte apps. No file path stated | Not documented | Yes. Text edits always wait for Send | Closed. Price not checked | Needs 3.24.18 or later; reported 27 Oct 2026 |
| [Omnigent "Live Edit"](https://github.com/omnigent-ai/omnigent/pull/14941) | Yes. Click text, an editor opens at that spot | Embedded browser pane of an agent app | "Send to agent" queues one request with each text before and after | Not described in the PR | Refuses elements that contain other elements; leaves text the page changed itself | Yes | Open source (Apache-2.0 per repo) | Open PR, 24 Nov 2026. Not shipped |
| [Onlay](https://github.com/malhashemi/onlay) | "Edit page mode"; retyping text in place is unverified | Yes. Chromium extension; Claude Code and Codex plugins | MCP server | Dev-only stamp plugin (Vite, Next.js, SvelteKit, Astro) tags blocks with file and line; otherwise "Source: unknown" | Not addressed | Yes. "send them as a batch" | MIT | Last commit 3 Dec 2026 |
| [Design Mode extension](https://designmode.app/) | Yes per changelog ("Rich-text editing"); how it starts is unverified | Yes. Chrome, Firefox, Safari | Markdown prompt, JSON, or MCP ("Send to agent") | Recorded values and selectors; changes grouped "by detected component/source context" | Not addressed | Yes. Changes tab | MIT, free | v3.3.1, 5 Dec 2026 |
| [Agent Markup](https://github.com/risonsimon/agent-markup) | Yes. Double-click, plain text, Enter saves | Yes. Chrome extension, any site | Clipboard prompt | Selector preferring id and data-testid, section heading, about 300 characters of original HTML. "search the codebase for the old text" | Not addressed | Yes. One session per site, grouped by page | MIT, free | Last commit 22 Nov 2026 |
| [Reword](https://github.com/Consultran/reword) | Yes | Yes. Extension, bookmarklet, userscript or drop-in script | Clipboard prompt with Old and New plus a JSON copy | Old-text search first; passes on source hints found in the DOM such as `data-sentry-source-file` | Lists search terms when copy is split across elements; otherwise not addressed | Yes | MIT, free | Last commit 19 Nov 2026 |
| [Nota](https://github.com/mitchnick/nota) | Yes. Enter saves, Esc reverts | Yes. Unpacked Chrome extension | Clipboard prompt | Rails view annotations give the template file when enabled; otherwise breadcrumb, HTML and nearby heading | Will not mark up a page Chrome has translated; otherwise not addressed | Yes. One list per origin; marks edits already in page source | MIT, free | 3 commits, 29 Sep 2026 |
| [Handoff](https://growthexperts.co/handoff) | Yes. "Click any text and type. Enter saves." | Yes. Chrome extension | Clipboard Markdown brief | CSS selector, original text, updated text | Not addressed | Yes | Free; source not stated | Date not stated |
| [Annotate & Edit](https://github.com/mattcolman/annotate-and-edit) | Yes, for headings, paragraphs, links and buttons | Yes. Chrome extension | Clipboard Markdown ("Copy for agent") | CSS selector and quoted text. No source mapping | Not addressed | Yes | MIT, free | v0.5.0, 21 Oct 2026 |
| [Agent Element Selector](https://github.com/janjcwebtech/agent-element-selector) | Yes. "retype text in place" | Yes. Chrome extension | Clipboard prompt | Short element reference | Not addressed | Yes | MIT | Last commit 1 Dec 2026 |
| [Tack](https://gettack.dev/docs) | An "Edit text" tab pre-filled with the current text | Yes. Script tag, npm or bookmarklet | Manual export. "There is no agent sync loop yet" | Visible text, nearest heading, CSS selector; shows source paths stamped by the dev server as a hint | Agent told to stop if the current text no longer matches | Yes | MIT | 0.6.0 |
| [Overwrite](https://chromewebstore.google.com/detail/overwrite/cpdicamgpabnlpkhhmggkbmclgkbaoom) | Click text, edit "in a focused overlay" | Yes. Chrome extension | JSON patch records, copied or downloaded | Optional selectors and DOM location context | Not addressed | Yes | Free; no repo listed | v0.3.2, 3 Jul 2026 |
| [EditCopy](https://editcopy.dev/) | A popover textarea that previews live into the element | Yes. Chrome extension or bookmarklet | Clipboard Markdown, "Search for" and "Replace with" | CSS selector, nearest heading, parent, neighbouring text. No file lookup | Not addressed | Yes, in memory only | MIT, free | v1.0.0, 20 Apr 2026 |
| [Changeling](https://chromewebstore.google.com/detail/changeling/dnjddliijnkmkbhmeiljdjpomhfghanp), [Poko](https://chromewebstore.google.com/detail/poko/lpagopmbfogohpnbohgpedgmdgflaanj) | Yes per listing | Yes. Chrome extensions | Copied change list or prompt | Unverified | Unverified | Yes per listing | Free | Both 15 Sep 2026 |
| [Groma](https://github.com/franco-dias/groma) | Yes, opt-in. "double-click any text on the page to rewrite it in place" | Yes. One script, npm, CLI | Clipboard bundle, or MCP through `gromajs` | Selector plus component from `data-component` / `data-source` attributes or framework readers | Not addressed | Yes. Edits tab | MIT | 1.2.1, 12 Nov 2026 |
| [browser-review-mcp](https://github.com/andor00/browser-review-mcp) | Edit tab, "change the texts", live preview. In place or in a panel: unverified | Yes, Claude Code only | MCP, one task per edit | Selectors, HTML, React component names and "the source file" (how: unverified) | Not addressed | Tasks are worked through one by one | MIT | 1.0.1, 4 Nov 2026 |
| [Subframe desktop app](https://docs.subframe.com/browser/making-live-edits) | Content is changed in an Inspector panel; typing on the page is not stated | Yes. Local codebase; built-in agent, Claude Code or Codex, or a copied prompt | Agent prompt | Not documented | Not documented | Yes. Change count in a toolbar, then Send | Closed, seat credits | Docs current |
| [Lovable "Edit text inline"](https://docs.lovable.dev/features/preview-toolbar) | Yes | No. Hosted | Lovable's agent | `lovable-tagger` Vite plugin | Accepted, slower | Yes. Send | Closed. 100 free edits, then credits | Changelog to 11 Dec 2026 |
| [Bolt Visual Edits](https://support.bolt.new/building/visual-edits) | Yes. Double-click | No. Hosted | The selected model, on Save | Unverified | Unverified | Yes. Batch above the chat box | Closed. Tokens on save | Launched 3 Sep 2026 |
| [Pastel](https://help.usepastel.com/en/articles/5063677-editing-text-in-a-canvas) | Yes. "Suggest text changes" | No. Client review of proxied sites; localhost unverified | MCP server and CLI expose `textContentBefore` and `textContentAfter` | None | Not addressed | Comments accumulate | Closed. Free plan, Pro $35/mo | CLI 1.0.6, 21 Oct 2026 |

### 2.2 Retype text on the page, and the tool writes source itself

| Tool | Retype in place | Where it works | How the edit is written | How text is mapped to source | Text that is not a literal | Batch | Licence, price | Last seen alive |
|---|---|---|---|---|---|---|---|---|
| [Vibe Visual Editor](https://github.com/andreykats/vscode-visual-editor) | Inline plain-text editor in a preview inside VS Code | Local Vite React apps, `h()` apps, plain HTML | VS Code `WorkspaceEdit`, saved by the user. A separate MCP bridge lets agents read the selection | Vite plugin indexes every string literal; `data-vve-loc` attribute | Not addressed; the index covers literals | Unsaved edits until Save | MIT | 0.3.0, 27 Oct 2026 |
| [midcode](https://midcode.app/) | Yes. "Double-click a heading, a button or a paragraph and type" | macOS app, local Vite projects (React, Preact, Solid) | Tool writes "a minimal diff". Agents run beside the canvas, optional | Its Vite plugin tags each JSX element with file and line | Not addressed | Each change written as made | Source availability not stated. $199 once, 3-day trial | v2.1.2 |
| [JSXcanvas](https://jsxcanvas.vercel.app/) | Yes | Local Vite dev server | Local server edits the syntax tree | "Each JSX element is tagged with its file and line during development" | "Values computed in code stay read-only" | Per edit | MIT, free | 0.1.1, 15 Oct 2026 |
| [FluxEdit](https://github.com/Dinesh2112/flux-edit) | Yes. Double-click | Local React and Vite | Babel parse, `magic-string` splice, re-parse before save | `data-fe-loc="file:line:col"`; `data-fe-dynamic="true"` inside `.map()` | Flagged, handling not described | Per edit, undo stack | MIT | 1.0.2, 22 Nov 2026 |
| [Vibedit](https://github.com/welingtondesosa/vibedit) | Yes | Local Next.js and Vite | `ts-morph` AST write through a local server | Babel plugin injects `data-vibedit-file` and `data-vibedit-line` | README lists "Text from props / i18n translation files" as supported; method not explained | Per edit, undo | MIT | Last commit 28 Apr 2026 |
| [Svelte Inline Edit](https://www.seanclark.dev/projects/inline-edit) | Yes | Local Svelte and Vite | Splice into the `.svelte` file, re-parse before write | Plugin stamps only elements it can safely edit | Refused: data, function calls, mixed expressions, duplicate array entries | Per edit | MIT | 0.1.3, 11 Oct 2026 |
| [Astro Visual Editor](https://github.com/OpaceDigitalAgency/astro-visual-editor) | Yes. Double-click | Local Astro dev server | Deterministic write on save of a reviewed batch | `data-astro-edit-file` / `data-astro-edit-path` annotations or route rules | "unprovable edits are refused rather than written" | Yes. Tray, then save | MIT | Last commit 24 Aug 2026 |
| [Dyad](https://github.com/dyad-sh/dyad) | Yes, static literals only | Local apps opened in Dyad; Pro plan | Babel parse, `recast` print, file write, commit | `@dyad-sh/react-vite-component-tagger`, `data-dyad-id="path:line:column"` | Not offered for editing | Yes. Save | Apache-2.0 plus FSL for the pro code; Pro $20/mo | v1.25.0, 7 Dec 2026 |
| [Replit Visual Editor](https://docs.replit.com/replitai/visual-editor) | Yes | Hosted only | Direct write for string literals; Agent for the rest | `@replit/vite-plugin-cartographer`, `data-replit-metadata` | Composite elements refused; complex changes go to Agent | Save | Closed. Direct edits use no credits | Changelog May 2026 |
| [CloudCannon](https://cloudcannon.com/documentation/developer-guides/set-up-visual-editing/visually-edit-text/) | Yes | Git-backed static sites; local dev server since Aug 2026 | Writes files, commits | Hand-added `data-editable` attributes with a file path and key | Templating inside a source region is flattened to plain text | Save | Closed. From $55/mo | v0.0.25 of the regions package, 8 Dec 2026 |
| [Intlayer visual editor](https://intlayer.org/doc/concept/editor) | No. Long-press opens a drawer | Local apps using Intlayer | Rewrites content declaration files (JSON, or TS/JS by Babel) | Wrapper element with dictionary key and key path | Only Intlayer-declared content | Per edit | Apache-2.0, free | 9.11.0, 7 Dec 2026 |
| [Pearwrite](https://github.com/jonasjancarik/pearwrite) | Yes | Agent-written HTML documents, not app projects | Server replaces the block in the HTML file; comments go to the agent | `data-id` attributes it adds to the file | Not applicable | Per edit | MIT | Last commit 17 Nov 2026 |

### 2.3 Select and describe only (no retyping)

| Surface | What the user does | What reaches the agent | Source |
|---|---|---|---|
| Orca Design Mode | Annotate, grab an element, or draw on a screenshot; notes collect in a tray and are sent together | HTML, computed CSS, cropped screenshot, and "the source file and line, if a dev-mode source map is available" | [docs](https://orca.dev/docs/browser/design-mode) |
| ChatGPT desktop app browser (the Codex in-app browser) | Annotate an element or area, write a comment | Selection and comment. An "Adjust" control previews "text, fonts, spacing, or colors"; whether that changes wording is unverified | [docs](https://learn.chatgpt.com/docs/browser.md?surface=app), [help](https://help-lb.openai.com/en/articles/20001277-using-the-built-in-browser-in-the-chatgpt-desktop-app) |
| Claude Code desktop Browser pane | Interact with the running app; a shortcut selects an element | Claude takes screenshots and inspects the DOM itself. No on-page text editing documented | [docs](https://code.claude.com/docs/en/desktop) |
| Devin Desktop Previews (formerly Windsurf Previews) | Select elements, "Send element" | Element inserted in the prompt as an @ mention | [docs](https://docs.devin.ai/desktop/previews) |
| VS Code integrated browser | "Add Element to Chat", "Comment on Elements" | Element HTML, CSS, optional screenshot; comments tied to elements | [docs](https://code.visualstudio.com/docs/debugtest/integrated-browser) |
| Paradev Design Mode | Click an element, type a note on a prompt card | Note sent to a CLI agent session | [vendor page](https://paradev.com/compare/visual-ui-editing-coding-agents) |
| Tidewave Inspector | Click one or several elements | Element details plus the server templates and client components that render it | [docs](https://tidewave.hexdocs.pm/inspector.html) |
| Agentation | Click, select text, multi-select or drag an area, then comment | Markdown with selectors and positions, or MCP | [README](https://github.com/benjitaylor/agentation) |
| React Grab | Hover an element and copy | Element plus component stack with source locations | [README](https://github.com/aidenybai/react-grab) |
| Vibe Annotations | Pin comments; tweak CSS properties in a panel | Annotations over MCP or clipboard, with component and source file "read from the page's real fiber tree" | [store listing](https://chromewebstore.google.com/detail/vibe-annotations/gkofobaeeepjopdpahbicefmljcmpeof) |
| Frontman | "Click a rendered element and ask for copy, spacing, color, or layout changes" | Its own in-browser agent | [docs](https://frontman.sh/llms-full.txt) |
| stagewise | Browse and prompt its built-in agent | Its own agent | [README](https://github.com/stagewise-io/stagewise) |
| EditUI | Click an element, "Write the change you want" | One copied prompt for the batch | [README](https://github.com/junetic/editui) |

## 3. Notes per tool

### 3.1 Agent-facing browser surfaces and annotators

**Cursor, now Grok Build.** The product page says "Cursor is now Grok Build" and the footer names SpaceX Super Intelligence LLC ([grok.com/product/build](https://grok.com/product/build)). `cursor.com/docs` addresses redirect to `docs.grok.com`.

- December 2025: a visual editor for the built-in browser with drag and drop, style controls and "point and prompt". No text retyping described ([blog, 11 Dec 2025](https://cursor.com/blog/browser-visual-editor)).
- By June 2026 (post updated 5 June 2026): Design Mode in the Agents Window. Click, multi-select, draw or speak; the agent gets "the element's identity (xpath, the component, attributes, computed styles, props from the fiber tree) and a screenshot" ([blog](https://cursor.com/blog/design-mode)).
- Current docs: the Annotate button, in-place text editing and batching, as quoted in the verdict. With "Batch edits" on, notes become numbered pins and one Send button submits them; text edits wait for Send in either setting. The canvas tab keeps an older mode without in-place text editing ([docs](https://docs.grok.com/build/agents-window/agent/design-mode)).
- What the agent receives for a note: tag, id, classes, attributes, selector path, the first 200 characters of visible text, size and position, six computed styles, a cropped screenshot, and in React, Vue and Svelte apps the component name and component stack (same page).
- Unverified: whether a text edit is delivered as explicit before and after text, which text is refused, and the release date. A secondary report dates Annotate to 27 October 2026 ([AlphaSignal](https://alphasignal.ai/news/cursor-turns-browser-sketches-into-instant-code-edits)).

**Omnigent Live Edit.** PR #14941, "Live Edit text on the embedded Browser pane's page", opened 24 November 2026 and still open. Click text and an editor opens at that spot; "Send to agent" queues one request listing each changed text before and after; elements that contain other elements are refused; at most 1,000 elements per session ([PR](https://github.com/omnigent-ai/omnigent/pull/14941)).

**Orca.** Design Mode lives behind an Annotate button with "Grab page element" and "Draw on screenshot". An annotation tray holds several notes; each has a comment and an intent; Send delivers them and removes them. No text retyping ([docs](https://orca.dev/docs/browser/design-mode)). MIT ([README](https://github.com/stablyai/orca)).

**ChatGPT desktop app browser (Codex).** `developers.openai.com/codex/app/browser` redirects to the ChatGPT docs. Annotate selects an element or area and saves a comment; the user then asks the agent to address the comments ([docs](https://learn.chatgpt.com/docs/browser.md?surface=app)). The help article describes "Ask for changes" on a localhost preview and says of Adjust, "The preview doesn't change the live website" ([help](https://help-lb.openai.com/en/articles/20001277-using-the-built-in-browser-in-the-chatgpt-desktop-app)).

**Claude Code desktop and Claude in Chrome.** The Browser pane docs describe previewing, a select-element shortcut and Claude verifying its own changes with screenshots and DOM inspection; no user-side text editing ([desktop docs](https://code.claude.com/docs/en/desktop)). Claude in Chrome is agent-driven browser automation, with no user annotation or editing mode ([docs](https://code.claude.com/docs/en/chrome)).

**Devin Desktop, VS Code, Paradev, Tidewave.** All select-and-describe, as in table 2.3. Tidewave lets several elements be clicked and changed in one prompt ([docs](https://tidewave.hexdocs.pm/inspector.html)).

**Agentation.** Annotation only: click, text selection, multi-select, area selection, animation pause. Licence is PolyForm Shield 1.0.0, not an open-source licence ([README](https://github.com/benjitaylor/agentation)). npm 3.1.2, 22 September 2026.

**React Grab.** Copies element context with a component stack such as `in LoginForm (at components/login-form.tsx:46:19)`; no editing. MIT ([README](https://github.com/aidenybai/react-grab)). npm 0.2.0, 16 August 2026; last commit 11 December 2026.

**Vibe Annotations.** v2.2.0, 29 October 2026. "Direct design edits" cover CSS properties, not text ([store listing](https://chromewebstore.google.com/detail/vibe-annotations/gkofobaeeepjopdpahbicefmljcmpeof)). PolyForm Shield.

**stagewise and Frontman.** Both are now their own agents. stagewise calls itself "an open source agentic IDE", AGPLv3 ([README](https://github.com/stagewise-io/stagewise)). Frontman is click-then-ask; client Apache-2.0, server AGPL-3.0 ([docs](https://frontman.sh/llms-full.txt)). Neither documents retyping text.

**Inspector, now Radius.** Inspector launched in February 2026 as a visual editor connecting to Claude Code, Codex and Cursor ([Product Hunt](https://www.producthunt.com/products/inspector-3)). Its domain now redirects to Radius, a macOS agent workspace from the same founders whose site does not mention visual editing ([radius.computer](https://radius.computer/), [YC](https://www.ycombinator.com/companies/radiusbrowser)). Whether Inspector had in-place text editing is unverified.

### 3.2 Small tools that retype and hand off to an agent

These are the direct matches. Common shape: a content script makes text editable, records old and new text, and exports one prompt.

- **Agent Markup.** "It has no backend, no accounts and makes no AI calls." Double-click makes an element editable "in place, as plain text"; edits to the same element merge; the prompt ends with "Tip: search the codebase for the old text or the class names above to locate each element." ([README](https://github.com/risonsimon/agent-markup))
- **Reword.** Credits Agent Markup. The prompt tells the agent to locate each element "by searching the codebase for its old text first". The drop-in script "stays inert unless the host is localhost, `*.local` or `*.test`" ([README](https://github.com/Consultran/reword)).
- **Nota.** "Edits happen in the page itself". Changes are re-applied after reloads and framework re-renders. "Once an edit reaches the page source, the panel marks it ✓ Already in the page source" and drops it from the prompt. Its example prompt is headed "Page changes for http://localhost:3000" ([README](https://github.com/mitchnick/nota)).
- **Handoff.** Made by a marketing agency. The brief tells the agent to "Treat comments as requests, not as finished copy." ([site](https://growthexperts.co/handoff))
- **Annotate & Edit.** Edits re-apply on reload by selector plus text match, and stale ones are flagged. Its README has a prior-art table of its own ([README](https://github.com/mattcolman/annotate-and-edit)).
- **EditCopy.** The earliest found: repository created 25 March 2026, store listing updated 20 April 2026, 7 users. Reading its source: the text goes into a popover textarea, not a contenteditable element; nothing persists across reload; there is no source or framework detection ([source](https://github.com/coreyrab/editcopy/blob/main/copy-editor.js), [listing](https://chromewebstore.google.com/detail/editcopy/aijeinpojpmhjmmgnadpkeagbnkmagie)). Inference from the same source: an element with inline child markup is read as flattened text and written back into its first text node, which would likely duplicate words. Not tested.
- **Overwrite.** Exports JSON "describing each change from 'text before' to 'text after'", with optional selectors and DOM context "to help a coding agent locate and apply source-code changes". 17 users ([listing](https://chromewebstore.google.com/detail/overwrite/cpdicamgpabnlpkhhmggkbmclgkbaoom)).
- **Design Mode extension.** A Figma-style side panel with Layers, Design and Changes. It records "style, text, DOM and comment changes" ([README](https://github.com/SandeepBaskaran/design-mode)). Hand-off by copied prompt, JSON export, or MCP in cloud, local or self-hosted mode; "The agent still edits the repo, and you review the diff." ([site](https://designmode.app/)). Changelog entries mention "whole-word text diffs" and "Rich-text editing preserves embedded page elements" ([changelog](https://designmode.app/changelog)). 93 stars.
- **Groma.** A Figma-style inspector in one script. "Groma describes the change; it does not write the code." The `gromajs` bridge accepts edits only from localhost origins and exposes MCP tools `get_edits` and `list_pages` ([README](https://github.com/franco-dias/groma), [usage](https://github.com/franco-dias/groma/blob/main/docs/usage.md)).
- **browser-review-mcp.** "Every comment, removal and edit becomes a task Claude reads over MCP, with selectors, HTML, React component names, the source file and screenshots." ([README](https://github.com/andor00/browser-review-mcp))
- **Onlay.** Extension, web inbox and MCP server, hosted or self-hosted. "An agent can change a page's source only when Onlay knows which file each block came from." Agents can post variants to preview on the live page ([README](https://github.com/malhashemi/onlay)). 8 commits.
- **Tack.** Each note has three anchors: visible text, nearest heading and CSS selector ([docs](https://gettack.dev/docs)).
- **Blip.** "Click any text on your live site and type to change it"; shares edits as Markdown or commits them to GitHub in one click. How it finds the file to commit is unverified. v1.0.2, 10 September 2026, 25 users ([listing](https://chromewebstore.google.com/detail/blip/kngcenmicokfcpichmbonpmkdnigjjog)).
- **Tweakpage.** "Double-click text and type straight on the page"; hands engineers a change list, with no agent wording. v1.2.1, 23 September 2026 ([listing](https://chromewebstore.google.com/detail/tweakpage/kicbechkfggmokgdceddemojfchjaadg)).
- **In-App Editor.** A script the agent adds to the site. Editing happens on a copy of the page; it copies "a prompt for Codex and a PNG screenshot". More layout than copy ([README](https://github.com/janpmz/in-app-editor)).
- **Changeling, Poko.** Known from store listings only ([Changeling](https://chromewebstore.google.com/detail/changeling/dnjddliijnkmkbhmeiljdjpomhfghanp), [Poko](https://chromewebstore.google.com/detail/poko/lpagopmbfogohpnbohgpedgmdgflaanj)).
- **Not a match.** EditUI attaches notes to elements and has no retyping ([README](https://github.com/junetic/editui)). Plinth hosts agent-made HTML documents and is not a dev-site editor ([README](https://github.com/mr0b0t0/plinth)).

### 3.3 Tools that write the edit to source themselves

See table 2.2. Points not in the table:

- **Vibe Visual Editor** is the only one that pairs a deterministic text write with an agent channel. Its MCP bridge exposes `open_preview`, `get_selection` and `get_preview_state`, but text edits do not go through the agent ([README](https://github.com/andreykats/vscode-visual-editor)).
- **midcode** is a paid macOS app by Akila Studio; agents "run beside the canvas with the user's own account" ([site](https://midcode.app/), [React page](https://midcode.app/integrations/react)).
- **JSXcanvas** refuses an edit if the code has moved since the page last updated, and notes that for React 19 component locations are "recorded at build time" ([site](https://jsxcanvas.vercel.app/)).
- **Svelte Inline Edit** describes itself as "No agent, no CMS, no desktop app" ([write-up](https://www.seanclark.dev/projects/inline-edit), [repo](https://github.com/optikalefx/vite-plugin-svelte-inline-edit)).
- **Astro Visual Editor** checks original-file hashes and validates `.astro` output with the Astro compiler before writing ([README](https://github.com/OpaceDigitalAgency/astro-visual-editor)).

### 3.4 Visual editors that write to code

- **Onlook.** Now a Mac desktop app, "a free, local-first editor", Apache-2.0. "Claude Code or ChatGPT runs on your Mac under your own subscription and edits the copy when you ask in the chat", inside a git worktree ([README](https://github.com/onlook-dev/onlook), [architecture](https://docs.onlook.com/developers/architecture)). The README describes double-click as opening an inline chat for that element. Direct text editing on the canvas is not documented: unverified. Last commit 12 December 2026.
- **Tempo.** Now "the AI software factory for product teams". The canvas shows live iframes of real routes; a Style Panel edits typography, colours, spacing and layout; "Every change writes back to source." ([docs](https://docs.tempo.new/), [canvas](https://docs.tempo.new/product/canvas)). Text-content editing and the write mechanism are unverified.
- **Builder.io Projects / Fusion.** Connects to a local repo through its CLI, VS Code extension or desktop app. "make edits using the AI prompt. Alternatively, you can also make edits manually." ([docs](https://www.builder.io/c/docs/projects-local-repo)). The mode docs do not describe Design mode editing ([toolbar](https://www.builder.io/c/docs/fusion-toolbar), [modes](https://www.builder.io/c/docs/fusion-mode-overview)). Text retyping, how manual edits become code and credit cost are unverified.
- **Subframe.** A design tool with a desktop app that connects to a local codebase and dev server. In its browser, select an element and "Change its props, styles, classes, or content in the Inspector panel", then review the changes in a toolbar and send them ([live edits](https://docs.subframe.com/browser/making-live-edits)). Connects to Claude Code and Codex by subscription sign-in; other tools through its MCP server ([agents](https://docs.subframe.com/agent/connecting-an-agent)).
- **Kombai.** "Double-click a text element on the Canvas to edit its content inline." Edits are staged; "Code design" or "Code element" turns them into code; layers "generated dynamically by your code" are locked and go to "Edit with AI" ([docs](https://docs.kombai.com/design/editor)).
- **Codux.** Its site reads "The Codux journey may be over..." and points to a successor at dazl.dev ([codux.com](https://codux.com/)).
- **Utopia.** Hosted editor; "you won't be able to edit projects in the file system on your machine if you install it locally" ([README](https://github.com/concrete-utopia/utopia)). Last commit 25 June 2025.
- **Pinegrow.** "the visual editor for real HTML and CSS", with its own AI Assistant ([docs](https://pinegrow.com/docs/)). Not checked further.
- **Makeswift and Plasmic.** Both have true in-place typing on their builder canvas, but the text lives in the vendor's store. Plasmic's codegen writes files one way with `plasmic sync` ([Makeswift](https://docs.makeswift.com/product/docs/the-visual-builder/components), [Plasmic](https://docs.plasmic.app/learn/codegen-guide/)).

### 3.5 Hosted app builders

| Builder | Text editing | Cost of a text edit | Route to source | Source |
|---|---|---|---|---|
| Lovable | In place. "Click the text you want to change. Type your change in place." Batch then Send | 100 free inline edits, each returning after 24 hours; then credits | Lovable's agent. "Visual edits are now fully AI-powered" (2 Apr 2026) | [toolbar](https://docs.lovable.dev/features/preview-toolbar), [changelog](https://docs.lovable.dev/changelog) |
| Bolt | In place. "Double-click the text to edit it." | "Bolt uses tokens only when you save your changes" | "The whole stack goes to the model at once" | [docs](https://support.bolt.new/building/visual-edits), [blog](https://bolt.new/blog/visual-edits) |
| Replit | In place. "If the text is a string in your source code, the edit applies immediately." | "Direct edits don't consume AI credits" | Direct write, Agent fallback | [docs](https://docs.replit.com/replitai/visual-editor) |
| v0 Design Mode | A side-panel field: "Directly edit the text content of an element." | "Normal credit billing applies" | A model. "It is not a deterministic DOM patch API." Up to 100 pending operations per Apply | [docs](https://v0.app/docs/design-mode), [API guide](https://v0.app/docs/api/v2/guides/design-mode) |
| Base44 | A toolbar "Text content" field | "editing text directly in the app editor doesn't use credits" | Platform applies it, no AI | [docs](https://docs.base44.com/documentation/building-your-app/design), [credits](https://docs.base44.com/Account-and-billing/Credits) |
| Figma Make | Properties panel; in-place retyping unverified | "Changes made with the properties panel use AI credits" on Apply | Agent | [help](https://help.figma.com/hc/en-us/articles/42009840449175) |
| Claude Design | In place on a design canvas, not a running app | "Direct edits use no tokens." | Changes the design; code is a separate import step | [help](https://support.claude.com/en/articles/14604416-get-started-with-claude-design) |
| Emergent | A panel; edits and comments count up, then Apply | Not checked | Agent | [blog](https://emergent.sh/blog/introducing-visual-edits) |
| Hostinger AI Builder | In place for static elements. "Content edits bypass the AI" | No AI cost in content mode | Direct | [feature page](https://www.hostinger.com/ai-builder/features/content-editing-mode) |
| Firebase Studio, Google AI Studio | Select or annotate and prompt only | n/a | Agent | [Firebase](https://firebase.google.com/docs/studio/get-started-ai), [AI Studio](https://aistudio.google.com/docs/aistudio-build-mode) |

Notes:

- Lovable's toolbar replaced the older Visual Edits on 10 June 2026. The 2025 design applied edits "without requiring AI intervention" ([blog](https://lovable.dev/blog/visual-edits)); that is superseded. Lovable is the only builder that says it accepts "Text that your app builds from data or translates" ([changelog, 7 Oct 2026](https://docs.lovable.dev/changelog)).
- v0's June 2025 launch said design edits cost no credits; the current API guide says the opposite.
- Dyad is the local, open-source member of this family and is in table 2.2. Its in-place editing needs Dyad Pro and is offered only where every child of the element is a text literal (code reading of [the repository](https://github.com/dyad-sh/dyad); [release notes](https://www.dyad.sh/docs/releases/0.30.0)).
- Firebase Studio is "sunsetting on March 22, 2027" ([docs](https://firebase.google.com/docs/studio/migrating-project)). The standalone Claude Design site "closes on December 14, 2026" and continues inside Claude artifacts ([help](https://support.claude.com/en/articles/14604416-get-started-with-claude-design)).

### 3.6 Website feedback tools

- **Pastel.** "In a canvas, you can now edit any text element on your page"; the edit "is then saved as a regular comment" ([help](https://help.usepastel.com/en/articles/5063677-editing-text-in-a-canvas)). It has an MCP server and a CLI ([MCP](https://help.usepastel.com/en/articles/16399713-connect-your-ai-agent-to-pastel-mcp-server.md)); the skill file shipped in the CLI package says that when `textContentBefore`/`textContentAfter` are present "those two fields are the whole ask". This is the only established review product found where a reviewer's retyped text reaches a coding agent as structured before and after. It is built around proxied or deployed sites; localhost is unverified.
- **BugHerd.** "Suggest Text Edits": highlight text on the page, then describe the change in a modal. "Every text edit lands on the in-built task board as a before-and-after." ([support](https://support.bugherd.com/en/articles/13680452-suggest-text-edits), [feature](https://bugherd.com/feature/suggest-text-edits)). Works on localhost ([support](https://support.bugherd.com/en/articles/11425125-using-bugherd-on-internal-websites-or-localhost.md)). Has a remote MCP server on all plans ([feature](https://bugherd.com/feature/mcp)); whether old and new text arrive as separate fields is unverified. From $50/mo.
- **Ruttl.** Had page text editing in 2021 ([blog](https://ruttl.com/blog/text-formatting)); the feature page now returns 404 and its current status is unverified. Has an MCP page: "Your AI agent gets the full page, version, and comment" ([MCP](https://www.ruttl.com/mcp)).
- **Jam.** In May 2021 it launched "Double click on any text on your website and type in new text to suggest new copy" ([post](https://strawberryjam.substack.com/p/launched-today-20x-faster-copy-edits)). Today it is a bug-reporting tool with an MCP server; the copy feature appears to be gone (inference).
- **Comment-only, dropped.** Marker.io (MCP exposes screenshots, logs and browser details: [page](https://marker.io/marker-mcp)), MarkUp.io, Huddlekit, Feedbucket, Userback, Usersnap, Webvizio, Punchlist. No retype mode was found on the pages checked.

### 3.7 In-context translation editors

These solved "click a string on the rendered page and edit it" years ago, for strings that have a key.

| Tool | How a rendered string is tied to its key | Where you type | Where the edit goes | Source |
|---|---|---|---|---|
| Tolgee | Invisible zero-width characters appended to each string encode key, namespace and default; a MutationObserver finds them | A dialog on Alt-click | Tolgee platform; local files only by `tolgee pull` | [wrapping](https://docs.tolgee.io/js-sdk/wrapping), [in-context](https://docs.tolgee.io/js-sdk/in-context) |
| Locize | Invisible metadata (`i18next-subliminal`), or `data-i18n` attributes, or exact text match | A popup with live preview on the page | Locize; local files by CLI sync | [docs](https://www.locize.com/docs/context) |
| Lokalise LiveJS | `data-lokalise` and `data-key` attributes, or wrapped key names | On the page | Lokalise. An `onSave` callback can "update your local database or files directly" | [docs](https://docs.lokalise.com/en/articles/1592525-livejs-web-in-context-editor) |
| Phrase | Key names rendered in place of text inside `{{__` and `__}}` delimiters | Unverified | Phrase Strings | [API](https://phrase.github.io/i18next-phrase-in-context-editor-post-processor/api) |
| Crowdin | A pseudo-language whose "translations" are identifiers, replaced by a script with editable labels | An editor overlay | Crowdin project | [docs](https://support.crowdin.com/in-context-localization/) |
| Intlayer | A wrapper custom element carrying dictionary key and key path | A drawer | Content declaration files in the repo | [docs](https://intlayer.org/doc/concept/editor) |

- All of Tolgee, Locize, Lokalise, Phrase and Crowdin now have MCP servers, but those manage keys and translations in the service. None receives edits made on the rendered page ([Tolgee](https://docs.tolgee.io/platform/integrations/mcp_server/about), [Locize](https://www.locize.com/docs/integration/mcp), [Lokalise](https://lokalise.com/product/mcp-server/), [Phrase](https://developers.phrase.com/en/mcp-server.md), [Crowdin](https://support.crowdin.com/developer/crowdin-mcp-server/)).
- None can touch a hardcoded literal. Locize states it: "other texts stay unlinked".
- LiveJS is on a legacy track: it is "not currently available in Lokalise Vantage" (same Lokalise article).
- Intlayer is the only one that writes repo files directly, and only for content declared through Intlayer.
- Tolgee is open source (Apache-2.0 platform outside `ee/`, MIT SDK) with a free tier; the others are closed services.

### 3.8 CMS visual editing

Most products here turned out to be click-to-jump, not type-in-place.

| Tool | A click does | Mapping | Edit goes to | Source |
|---|---|---|---|---|
| Sanity Visual Editing | Jumps to the field in Studio | Stega: "invisible characters appended to string values", from Content Source Maps | Sanity dataset | [overlays](https://www.sanity.io/docs/visual-editing/visual-editing-overlays), [stega](https://www.sanity.io/docs/visual-editing/stega) |
| Vercel Toolbar Edit Mode | Opens "the related CMS field for editing" | Stega through `@vercel/stega` | Whichever CMS owns the field | [docs](https://vercel.com/docs/edit-mode) |
| Storyblok | Opens the block's form | `data-blok-uid` attributes, bridge script in an iframe | Storyblok | [docs](https://www.storyblok.com/docs/concepts/visual-editor) |
| TinaCMS | Focuses a sidebar form field | `data-tina-field` attribute | Markdown and JSON files; local filesystem in local mode | [tinaField](https://tina.io/docs/contextual-editing/tinafield), [FAQ](https://tina.io/docs/faq) |
| Netlify Visual Editor (Stackbit) | Type in place | `data-sb-object-id`, `data-sb-field-path` | Content source; local files when run locally | [inline editor](https://docs.netlify.com/manage/visual-editor/visual-editing/inline-editor.md), [local](https://docs.netlify.com/manage/visual-editor/local-development.md) |
| CloudCannon | Type in place | `data-editable`, `data-prop`; "source" regions for hardcoded HTML | Files in git | [text](https://cloudcannon.com/documentation/developer-guides/set-up-visual-editing/visually-edit-text/), [source regions](https://cloudcannon.com/documentation/developer-articles/configure-source-editable-regions/) |
| Framer on-page editing | Type in place on the published site | Framer renders from its own project | Framer project, then review | [help](https://www.framer.com/help/articles/on-page-editing/) |
| Uniform, Puck, Adobe Universal Editor | Type in place | React wrapper or field config or `data-aue-*` attributes | Vendor store | [Uniform](https://docs.uniform.app/docs/guides/composition/visual-editing/activate-inline-editing), [Puck](https://puckeditor.com/docs/api-reference/fields/text), [Adobe](https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/implementing/developing/universal-editor/attributes-types) |
| DatoCMS, Contentful, Hygraph, Directus, Strapi, Contentstack | Jump to the field, or a form in a drawer or popover | Stega or id and field-path attributes | The CMS | [DatoCMS](https://www.datocms.com/docs/visual-editing), [Contentful](https://www.contentful.com/developers/docs/tutorials/preview/inspector-mode), [Hygraph](https://hygraph.com/blog/introducing-click-to-edit), [Directus](https://directus.com/docs/guides/content/visual-editor/studio-module), [Strapi](https://docs.strapi.io/cms/features/preview) |
| Keystatic, Decap, Pages CMS | Forms; no editing on the real rendered site | None | Files in git | [Keystatic](https://keystatic.com/docs/local-mode), [Decap](https://decapcms.org/docs/configuration-options/), [Pages CMS](https://pagescms.org/docs/) |

- **Netlify Visual Editor was the nearest CMS-side relative**: in-place typing on a local dev server, writing local files, "you decide whether and when to commit and push". It was deprecated on 10 November 2026 with end of life on 8 February 2027. The notice says it "was designed before prompting updates was a common way people worked" and points users to agents ([changelog](https://www.netlify.com/changelog/2026-11-10-visual-editor-deprecation/)).
- **CloudCannon is the only one that reaches hardcoded text**, through source editable regions that rewrite the HTML between the tags. Each element needs hand-added attributes naming its file and key. It gained a local dev command in August 2026 ([CLI](https://cloudcannon.com/documentation/developer-reference/cli/)); whether edits made there are written to disk is unverified.
- Every tool in this group edits modelled content only. None hands a page edit to a coding agent. Sanity, Storyblok and Framer have MCP servers for content, separate from visual editing ([Sanity](https://www.sanity.io/docs/compute-and-ai/mcp-server), [Storyblok](https://www.storyblok.com/docs/libraries/mcp-server), [Framer](https://www.framer.com/help/articles/framer-mcp/)).

### 3.9 Browser built-ins

- **`document.designMode`.** "controls whether the entire document is editable" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Document/designMode)). It makes everything typeable and records nothing.
- **VisBug.** Lists "Edit any text" among its features. The repository was archived on 15 September 2026 ([repo](https://github.com/GoogleChromeLabs/ProjectVisBug)). Nothing is exported or written.
- **Chrome DevTools workspaces.** Changes made in the Sources panel are saved to local files. "DevTools doesn't save changes to DOM that you make in the Elements panel", so retyping text there never reaches a file. Automatic connection uses a `.well-known/appspecific/com.chrome.devtools.json` file served by the dev server ([docs](https://developer.chrome.com/docs/devtools/workspaces)).
- **Chrome DevTools AI assistance.** "you can save style changes suggested by AI assistance back to CSS source files on your computer" through "Apply to workspace". CSS only; text and HTML are not mentioned ([docs](https://developer.chrome.com/docs/devtools/ai-assistance/styling)).

### 3.10 Click-to-source plumbing

- **code-inspector-plugin.** Compile-time injection of `data-insp-path` (the constant is in [the source](https://github.com/zh-lx/code-inspector/blob/main/packages/core/src/shared/constant.ts)). Supports webpack, Vite, Rspack, esbuild, Turbopack and others, across Vue, React, Preact, Solid, Qwik, Svelte and Astro ([README](https://github.com/zh-lx/code-inspector/blob/main/packages/code-inspector-plugin/README.md)). MIT. npm 2.0.9, 12 September 2026.
- **TanStack Devtools source inspector.** Its Vite plugin "adds a `data-tsd-source="filepath:line:column"` attribute to every JSX element" ([docs](https://tanstack.com/devtools/latest/docs/source-inspector)).
- **LocatorJS.** Two variants: one based on React DevTools data and a "data-ids variant" in which "You need a babel plugin to gather all the component's locations in their files" (`@locator/babel-jsx`, or `@locator/webpack-loader` for Next.js) ([docs](https://www.locatorjs.com/install/react-data-id), [repo](https://github.com/infi-pc/locatorjs)). MIT. npm 2.0.0, 1 November 2026.
- **click-to-react-component.** Its README says it works with frameworks "that use @babel/plugin-transform-react-jsx-source" and does not mention React 19 ([README](https://github.com/ericclemmons/click-to-component)). Last release 1.1.3, 23 September 2025.
- **React 19 and `_debugSource`.** The React pull request "Remove __self and __source location from elements" (#28265, merged 7 February 2024) removed those fields "along with all the places using it like the `_debugSource` on Fiber". Its description says "This removes source location info from React DevTools and React Native Inspector" and "the DEV only Babel transforms are effectively deprecated" ([PR](https://github.com/facebook/react/pull/28265)). The replacement is lazily computed component stack frames, which point at where a component is called, with less precise line numbers.
- **Workarounds seen.** `vite-plugin-react-click-to-component` 3.1.0 added experimental React 19 support by patching the JSX dev runtime "to reinject into Fiber node the source prop added by JSX transform" ([changelog](https://github.com/ArnaudBarre/vite-plugin-react-click-to-component/blob/main/CHANGELOG.md)). Lovable's tagger moved the same way: from version 1.1.12 it wraps `react/jsx-dev-runtime` and records `file:line:col` on each DOM node, where earlier versions stamped `data-lov-id` attributes (code reading of the [npm package](https://www.npmjs.com/package/lovable-tagger)).

## 4. How text is mapped to source, and where it breaks

There are six techniques in use. None maps "this rendered sentence" to "this string in this file" in the general case.

### 4.1 Build plugin stamps each element with file and line

A dev-only compiler plugin adds an attribute to every element it emits.

| Package | Attribute or record | Used by |
|---|---|---|
| `lovable-tagger` | Earlier: `data-lov-id="path:line:col"`. Now: source recorded on the DOM node by a wrapped JSX dev runtime | Lovable |
| `@replit/vite-plugin-cartographer` | `data-replit-metadata`, `data-component-name` | Replit ([npm](https://www.npmjs.com/package/@replit/vite-plugin-cartographer)) |
| `@base44/vite-plugin` | `data-source-location`, `data-dynamic-content`, `data-arr-*`, `data-collection-*` | Base44 ([npm](https://www.npmjs.com/package/@base44/vite-plugin)) |
| `@dyad-sh/react-vite-component-tagger` | `data-dyad-id="path/to/file.tsx:line:column"` | Dyad ([npm](https://www.npmjs.com/package/@dyad-sh/react-vite-component-tagger)) |
| `code-inspector-plugin` | `data-insp-path` | Open-in-editor |
| `@tanstack/devtools-vite` | `data-tsd-source` | Open-in-editor |
| FluxEdit plugin | `data-fe-loc`, `data-fe-dynamic` | FluxEdit |
| Vibedit Babel plugin | `data-vibedit-file`, `data-vibedit-line` | Vibedit |
| `@vibe-visual-editor/vite-plugin` | `data-vve-loc` plus an index of every string literal | Vibe Visual Editor |
| Onlay stamp plugin | Source file and line per block | Onlay |

What a stamp gives: the element that wraps the text, not the text. That is enough when the text is a literal child of that element. It is not enough when the text arrives as a prop, a variable, a translation call, a mapped array item or a fetch result, because the stamped line then holds `{title}` and the words live somewhere else.

How tools react to that:

- **Refuse.** Dyad offers editing only when every child is a text literal. Svelte Inline Edit refuses text from data, function calls and mixed expressions. JSXcanvas: "Values computed in code stay read-only". Base44 marks elements `data-dynamic-content` and tells the user "Use the AI chat to change dynamic text" ([docs](https://docs.base44.com/documentation/building-your-app/design)).
- **Fall back to an agent.** Replit applies literal edits directly and routes the rest to Agent. Lovable sends inline edits to its agent and notes that data-built or translated text "still takes a little longer".
- **Detect loops.** Replit's injected script makes an element editable only when no other DOM node shares its metadata, so loop-rendered items are excluded (code reading of the cartographer package). FluxEdit flags `.map()` output. Base44 and JSXcanvas allow items of an array written out in code.

### 4.2 React internals

Before React 19, dev builds carried `_debugSource` on each fiber, fed by a Babel transform, and click-to-source tools read it. That was removed (section 3.10). What remains is the owner or component stack, which names components and call sites, and a hook into the DevTools global.

- Cursor/Grok Build sends "the component name and component stack", not a file path ([docs](https://docs.grok.com/build/agents-window/agent/design-mode)).
- React Grab copies a component stack with file, line and column ([README](https://github.com/aidenybai/react-grab)). Third-party generated docs say it reads the owner stack through the `bippy` library and resolves it with source maps; that mechanism is not stated in the README and is unverified here.
- Vibe Annotations says it reads "the React or Vue component and its source file" from the fiber tree ([listing](https://chromewebstore.google.com/detail/vibe-annotations/gkofobaeeepjopdpahbicefmljcmpeof)).

This gives a component, again not a string. It also exists only in development builds.

### 4.3 Source maps

Orca attaches "the source file and line, if a dev-mode source map is available" ([docs](https://orca.dev/docs/browser/design-mode)). Chrome DevTools workspaces use source maps to tie served files to local ones ([docs](https://developer.chrome.com/docs/devtools/workspaces)). Source maps describe code positions, so they locate the component that rendered an element; they say nothing about where a piece of data came from.

### 4.4 Server template annotations

Nota uses Rails view annotations when they are enabled, so "The agent opens the right file instead of grepping" ([README](https://github.com/mitchnick/nota)). Tidewave's inspector "understands both server-side templates and client-side components" ([docs](https://tidewave.hexdocs.pm/inspector.html)); its mechanism is not named on that page.

### 4.5 No mapping: the agent searches for the old text

This is what most of the hand-off tools do. The prompt carries old text, new text, a selector and some context, and the agent greps. EditCopy, Handoff, Overwrite, Annotate & Edit, Agent Markup, Reword and Tack all work this way; Reword and Tack add any source-path attributes they happen to find in the DOM. v0 does the same thing with a model: its edit descriptors "are not checked preconditions" ([API guide](https://v0.app/docs/api/v2/guides/design-mode)).

### 4.6 Content keys

- **Translation keys.** Invisible characters (Tolgee, Locize), data attributes (Lokalise, Locize), key names shown in place of text (Phrase, Crowdin) or wrapper elements (Intlayer). Exact for keyed strings, blind to literals.
- **CMS fields.** Stega characters from Content Source Maps (Sanity, Vercel, DatoCMS, Contentful, Strapi) or id and field-path attributes (Storyblok, Tina, Netlify, Directus, Hygraph, CloudCannon). Exact for modelled content, blind to literals. Stega has its own costs: Vercel warns it "can change how text is laid out, break code that parses the text, or attach the edit link to the wrong element" ([docs](https://vercel.com/docs/edit-mode)).

### 4.7 Where each case breaks

| Case | What the sources show |
|---|---|
| Literal text directly inside an element | Works everywhere. Deterministic writers handle it without a model |
| Text with inline markup (a link or bold inside a sentence) | Replit refuses composite elements. The Omnigent PR refuses elements that contain other elements. Dyad excludes nested JSX. Nota's prompt says "Keep any links or other markup inside it". Reword lists search terms when copy is split across elements |
| Text from a variable, prop or computed expression | Refused by Dyad, JSXcanvas, Svelte Inline Edit and Base44. Sent to the agent by Replit and Lovable. Not mentioned by any clipboard hand-off tool |
| Items rendered in a loop | Excluded by Replit; flagged by FluxEdit; allowed for arrays written in code by JSXcanvas and Base44; duplicates refused by Svelte Inline Edit |
| i18n strings | Dyad excludes `t()` calls. Lovable accepts translated text. Vibedit claims support without explaining it. Nota will not mark up a page while Chrome has it translated. The hand-off extensions say nothing. Translation editors handle it, but only inside their own service |
| CMS or database content | Base44 stamps `data-collection-*` for its own database. Lovable routes it to its agent. CMS visual editors handle their own fields. The hand-off extensions say nothing |
| Server-rendered components | One translation tool notes "Text that only a Next.js Server Component renders is not editable on the page" ([Comvi](https://comvi.io/docs/i18n/plugins/in-context-editor)). LocatorJS's webpack example applies its loader only to the client bundle |
| Markdown and MDX bodies | Astro Visual Editor refuses unstructured MDX body edits. CMS tools handle modelled Markdown. The hand-off extensions say nothing |
| The source moved since the page rendered | JSXcanvas refuses the edit. Astro Visual Editor checks file hashes. Tack tells the agent to stop if the current text no longer matches. Annotate & Edit and Reword flag stale edits |

Inference. Text search by an agent, the default for the tools closest to the idea, has failure modes that no source discusses: the same string appearing in several files or several times in one file; rendered text that differs from source text because of CSS `text-transform`, collapsed whitespace, HTML entities, truncation, pluralisation or interpolation; a string that lives in a shared component, so one edit changes every page that uses it; and text that is not in the repository at all. A capable agent resolves many of these by reading the code, but nothing in these tools' prompts warns it which case it is in, and nothing checks afterwards.

## 5. The gap

Stated bluntly: the core interaction is a commodity. A content script, an editable element, a list of old and new strings and a prompt template were built independently by at least a dozen small projects in 2026, and one major vendor ships the same interaction in its own product. A new tool whose whole pitch is "retype copy on the page and send it to your agent" joins a crowded field.

What none of the tools found does (each point is an inference from the absence of the feature in the sources above):

1. **Ship it, vendor-neutral, inside the browser of an agent workspace.** Cursor/Grok Build has it for its own agent only. Omnigent has an open pull request. Orca, the ChatGPT desktop app, Claude Code desktop, Devin Desktop, VS Code, Paradev and Tidewave document selecting and describing, not retyping. The neutral tools live in Chrome as extensions, and most hand off through the clipboard.
2. **Tell the agent what kind of text each edit is.** The hand-off tools send old text and new text and leave the rest to grep. The tools that do know whether text is a literal (Dyad, Replit, Base44, JSXcanvas, Svelte Inline Edit) use that knowledge only to refuse the edit or to switch to their own agent. Onlay stamps file and line but not kind. No tool found classifies an edit as "JSX literal at file:line", "value of translation key X in locale file Y", "CMS or database content, not in the repo", or "assembled from variables", and passes that to an outside agent.
3. **Combine a direct write for plain literals with an agent for everything else, on a local project.** Replit does exactly this, hosted. Vibe Visual Editor has both halves locally but does not connect them.
4. **Close the loop.** Nota notices when an edit has reached the page source, and Annotate & Edit and Reword flag stale edits. No tool found re-checks the rendered page after the agent finishes and reports which edits did not land or landed in more places than intended.
5. **Treat copy as its own job.** No tool found warns that a string is shared across pages, groups identical strings, keeps the rendered and source forms apart (casing, truncation), or exports the batch as a reviewable copy diff for a non-developer. Pastel and BugHerd come closest on the review side but are built for client feedback on deployed sites.

Also worth knowing before building:

- Netlify shut down the closest CMS-side product in November 2026, saying prompting had replaced it.
- The React 19 removal of `_debugSource` means a tool that wants file and line for React needs its own build plugin or a patched JSX dev runtime, which is the route Lovable, Replit, Base44, Dyad and Onlay take.
- Builders split on cost. Replit, Base44, Dyad and Hostinger say direct text edits bypass the model or use no credits. Lovable, Bolt and v0 route them through a model and charge, with Lovable giving a free allowance.

## 6. Open questions

Unverified points that would change the picture if settled:

- **Cursor / Grok Build.** Whether a text edit reaches the agent as explicit before and after text; which text it refuses; the release that added in-place text editing; pricing after the rename.
- **ChatGPT desktop app browser.** Whether "Adjust" can change the wording of an element or only its styling.
- **Omnigent.** Whether PR #14941 is merged and released.
- **Onlay.** Whether Edit page mode retypes text in place; its MCP tool names.
- **Design Mode extension.** How a text edit is started on the page and what a recorded text change contains.
- **browser-review-mcp.** Whether text is typed on the page or in the panel; how it determines the source file.
- **Blip.** How a page edit is mapped to a file for its GitHub commit.
- **Inspector / Radius.** Whether Inspector's visual editing, including any text editing, survives in Radius.
- **Onlook, Tempo, Builder.io Fusion.** Whether text can be retyped on the canvas and how such an edit becomes code.
- **Lovable.** Whether an edit to a plain literal skips the model.
- **Bolt.** The mapping mechanism and what happens to dynamic text.
- **Replit.** The write-back implementation; whether edits to several elements go in one save.
- **v0, Figma Make.** Whether text can be retyped on the page rather than in a panel.
- **Pastel, BugHerd, Ruttl.** Localhost support (Pastel, Ruttl); whether BugHerd's MCP returns original and suggested text as separate fields; whether Ruttl's edit mode still exists.
- **React Grab.** The exact mechanism for source locations under React 19.
- **CloudCannon.** Whether edits made under its local dev command are written to disk.
- **Changeling, Poko, Agent Element Selector.** Everything beyond their listings and README summaries.
- **Not checked at all.** Prices for Bolt, Replit, Base44, Figma and Hostinger; Contentful Studio; React Bricks; Nuxt Studio's on-page behaviour; Atarim (its site blocked automated reading); several hosted builders seen only in search results.

Not researched: how well agents actually apply these prompts. No tool publishes a success rate for text-search hand-offs, and nothing here was installed or run.
