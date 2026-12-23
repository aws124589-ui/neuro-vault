# NEURO//VAULT Help Q&A

> This text documents how every feature works and why it was designed that way. Settings → Help and the AI assistant both answer from it.
> **Whenever a feature is added, changed or removed, update this file and the Chinese qa.zh-TW.md together** (format: see src/help/index.ts).

## Getting started {#start}

### What is this app for? {#start.what}
Keywords: intro, purpose, knowledge graph, map
NEURO//VAULT is a personal knowledge tool built around a **relationship map**: it turns notes, documents and AI chats into a knowledge map where you **see how things relate and can trace every source**.

- Each note is a node on the map; links between nodes show relationships
- Everything the AI organizes carries a source (PDF page, message number); one click takes you back to the original
- Works with local AI (Ollama, LM Studio) and online AI (OpenAI-compatible services); without AI it is still a regular note tool

### What should I do first? {#start.first}
Keywords: beginner, getting started, first steps
Actions: action:add action:aiSettings action:tour
1. Click "＋ New" in the toolbar and choose "Note" to create your first node, then type a title and content in the panel on the right
2. To use AI features (document analysis, Q&A, chat), use the "AI setup guide" to check this computer and get a suggested model (it opens on first launch; later it's in "Settings → Environment"); advanced users can pick one themselves in "⚙ Settings → AI model"
3. If you already have material, use "More → Document analysis" to turn documents into a map, or "Bring Your Chats" to import chats from other AIs
4. To get to know the screen first, click "▶ Start guided tour" in "Settings → Help"

### What is the AI setup guide? {#start.aiSetup}
Keywords: install, setup, guide, Ollama, model, suggested, graphics card, VRAM, beginner, first time
Actions: action:aiSetup set:env
It checks whether this computer can run AI locally and sets it up step by step. It opens automatically on first launch if AI isn't set up; later, click "Start detecting" in "Settings → Environment → AI setup guide" any time.

It detects graphics memory, whether Ollama and LM Studio are running and which models they have, then:

- **You already have a usable model**: pick one and click "Use this model"
- **Ollama without a model**: suggests Qwen3.5 9B (about a 6.6 GB download, free and usable commercially); it downloads only when you click "Download and set up", then switches to the text-only version with a 16K context automatically
- **Ollama installed but not running**: open Ollama from the Start menu, then click "Detect again"
- **No Ollama**: explains the installer is about 1.5 GB and opens Ollama's official download page for you to download and install
- **Less than 8 GB of graphics memory**: local models will be slow or won't run; an online service is recommended (you can still download)

If you don't want AI on this computer, choose "Use an online service" or "No AI for now"; experienced users click "I'm an advanced user, I'll set it up myself" to go straight to the AI settings.

### Where is my data stored? Is it uploaded? {#start.data}
Keywords: folder, storage, location, privacy, upload, cloud
Actions: set:env
Everything is stored in the vault folder on this computer (an SQLite database). See and open the location in "Settings → Environment".

- Changes are saved automatically, no Save button needed; when you close the app, it finishes writing what you just typed or moved before closing
- The app itself never uploads your data
- Only when you use an **online AI service** is the note content sent for analysis transmitted to that provider; use a local model for sensitive data
- Automatic backups made before importing a backup are kept in `vault\backups` in the same folder. When an app update needs to upgrade the vault to a new data structure, the first launch also saves a full copy of the old database there first (named like `vault-v9-before-upgrade-….db`), so there's a way back if the upgrade goes wrong. If that backup fails (for example the disk is full), the vault isn't upgraded, your data stays untouched, and the app tells you why

### Windows says "Windows protected your PC" when I open the installer. Is that normal? {#start.unsigned}
Keywords: SmartScreen, unsigned, signature, protected your PC, run anyway, installer, unknown publisher
The installer isn't digitally signed yet, so Windows may show this warning the first time. If you got the installer from the project's official release page (or built it yourself), click "More info" → "Run anyway".

### The app won't open and says WebView2 is missing. What do I do? {#start.webview2}
Keywords: won't open, can't start, WebView2, crash, error message
The app draws its screens with Microsoft Edge WebView2, which is built into Windows 11 and up-to-date Windows 10. If it's missing, a message appears when you open the app; click "Yes" to open Microsoft's download page, install it (free) and open the app again.

If the app can't start for another reason, a message box explains why instead of nothing happening. Your data is kept in a separate folder (see "Where is my data stored"), so reinstalling the app doesn't affect it.

### Is my data kept after uninstalling? How do I delete everything? {#start.uninstall}
Keywords: uninstall, remove, delete the app, clear data, delete everything, reinstall, leftovers
Actions: set:env
**Uninstalling removes only the app itself; your data is kept by default**, so it's all there if you reinstall. To delete everything:

1. **Export a backup first** ("More → Export") in case you want it back later
2. Uninstall the app (Windows "Settings → Apps"). If you installed with setup.exe, the uninstaller has a "Delete the application data" checkbox that also deletes the two folders below
3. If you didn't tick it, delete these two folders yourself (paste them into File Explorer's address bar to open them):
   - `%APPDATA%\io.github.aws124589-ui.neurovault`: the vault (`vault`: all tabs, nodes, chat history, attachment paths, personal knowledge base and the automatic backups made before imports), settings and token usage
   - `%LOCALAPPDATA%\io.github.aws124589-ui.neurovault`: screen cache and temporary files
4. **API keys** for online AI services are stored in Windows Credential Manager, not in those folders: open "Control Panel → Credential Manager → Windows Credentials" and remove the entries whose name contains `io.github.aws124589-ui.neurovault` (or delete the keys in "Settings → AI model" before uninstalling)

Not deleted: the original files of attachments (attachments only record the path; the files stay where they are), folders synced into the personal knowledge base, backup files you exported, and Ollama / LM Studio with their downloaded models (they are separate programs).

See and open the current vault location in "Settings → Environment".

### How do I change the interface language? {#start.lang}
Keywords: language, English, Chinese
Actions: set:language
Choose it in "Settings → Language". The AI's default prompts switch to the same language; prompts you edited are kept separately for each language.

### Why are some buttons grey or unresponsive? {#start.disabled}
Keywords: grey, disabled, unavailable, not working
Usually one of these:

- **The current tab is locked**: while locked, nodes are hidden and editing, Q&A, chat and document analysis are disabled; unlock the tab first
- **No AI model is set up**: items in the "More" menu that need AI say "set up an AI model first"; when opened they show a notice with an "Open AI settings" button, and their Start, Ask and Send buttons are disabled. The AI assistant can still find answers in the help without one
- **The tab has no nodes**: e.g. "Pin all" and "Clear page" are unavailable on an empty tab

### What does "(experimental)" after a name mean? {#start.experimental}
Keywords: experimental, beta, testing, unstable, feedback, report
The feature is still being improved: it isn't finished, or hasn't been fully tested with real data. You can use it, but results may not be what you expect, and its interface and behavior may change. Currently marked:

- **Chat attachments**: attaching images or scanned PDFs depends on whether the model can see images

If you run into problems or have ideas, please report them; the mark is removed once a feature is verified.

## Canvas and view {#view}

### How do I zoom and move around? {#view.zoom}
Keywords: zoom, pan, drag, scroll wheel, lag, slow, many nodes, labels missing
- Scroll wheel: zoom smoothly around the mouse pointer (each notch glides over about 0.1 s instead of jumping)
- Drag empty space: pan
- Drag a node: move it
- "100%" in the toolbar: back to the default view

With many nodes (for example a few thousand imported chats) zoomed far out, glows, pulse rings, text shadows and the label under each name are skipped to keep things smooth, names too small to read (under 7 px) are hidden, and nodes outside the view aren't drawn; zooming in brings them back. While zooming, names scale along with the view (they may look slightly soft) and turn crisp again once you stop, so zooming doesn't hitch. When you jump to a node from Q&A, search or the index while zoomed out below 80%, the view also zooms in to 80% so you can tell where it went.

### I lost my place. How do I get back? {#view.reset}
Keywords: reset, view, lost, center, 100%
Actions: action:resetView
Click "100%" in the toolbar to reset the view. Each tab remembers its own view and restores it when you switch back.

### Why are some nodes bigger and brighter? {#view.rank}
Keywords: rank, TOP5, TOP5%, percentile, size, brightness, custom ranks
Actions: set:appearance
Rank is the percentile of a node's link count within its tab: by default the most-linked 5% are marked TOP5%, the top 15% TOP15% and the top 25% TOP25%; higher ranks are bigger and brighter. Nodes with the same number of links share the same rank, and nodes without links aren't counted. Ranks are computed on the fly, never saved, and change with the link count.

You can change the cut-offs in "Settings → Appearance → Node ranks": up to 3 levels, smallest first, in percent (e.g. 3 / 10); leave one blank for fewer levels, or click "Reset to 5% / 15% / 25%".

### Why do nodes move on their own, and why do they stop after a while? {#view.layout}
Keywords: auto layout, moving, floating, stopped, frozen, lag, CPU, many nodes
Unpinned nodes arrange themselves: they push each other apart, linked nodes pull together, and nodes with more links move toward the center. The layout starts again when you open a tab, add or delete nodes and links, drag, pin, or color a zone, then slows down and stops within about 20 seconds; after that nodes only float gently and the layout isn't computed anymore. With many nodes the forces would keep pulling against each other forever, so the layout is made to stop.

### How do I hide the IDs and ranks under node names? {#view.meta}
Keywords: ID, N-01, TOP, hide, show
Actions: set:appearance
Turn off "Node IDs and ranks" in "Settings → Appearance".

### What are the coordinates at the top? {#view.coords}
Keywords: node count, link count, NODES, LINKS, 99+, coordinates, grid, position
Actions: set:appearance
X and Y at the top are the **grid cell** under the mouse (one cell is 44 pixels, the same grid used for pinning), and BLOCK below is the block (5×5 cells, the same as block coloring); with a node selected, they show that node's cell. Turn off "Show coordinates" in "Settings → Appearance" if you don't need it.

Next to it, NODES and LINKS are this tab's node and link counts: shown as is below 100, otherwise rounded down to the leading digit (863 shows 800+, 2,672 shows 2000+); hover for the exact number.

### How do I turn off glow, scan lines and other effects? {#view.fx}
Keywords: effects, glow, scan lines, animation, performance, lag
Actions: action:fx set:appearance
Turn off "Visual effects" in "Settings → Appearance", or assign "Visual effects" to a custom button to toggle it in one click. On a slow computer or a large map, turning effects off makes things smoother.

### What are the beeps? How do I turn them off or down? {#view.sound}
Keywords: sound, audio, beep, sound effects, volume, mute, quiet
Actions: action:sound set:appearance
These are sound effects: clicking a node, adding, deleting, linking, unlinking, pinning, coloring (nodes and blocks), copying a note, undo, redo, switching tabs, keyboard navigation, locking, unlocking, a wrong password, import and export each play a short beep. Different actions use different pitches (creating and finishing are higher; deleting and errors are lower), so you can tell it worked without looking. In "Settings → Appearance" you can turn off "Sound effects" or drag "Volume" (a sample plays when you let go); you can also assign "Sound effects" to a custom button to toggle it in one click.

The sounds are synthesized on the fly; no audio files are bundled. Only your own actions make sounds: steps carried out by the AI assistant, AI auto-processing runs with many steps, and idle auto-lock stay silent.

### How do I hide the link lines? {#view.links}
Keywords: hide links, show links, link lines, too many lines, cluttered, hard to see, H
Actions: action:links set:appearance
Press **H**, or assign "Hide/show links" to a custom button; you can also turn off "Show links" in Settings → Appearance. While hidden only the nodes are drawn; the selected or hovered node still shows **its** links so you can see where it connects, and Q&A reasoning paths and links pointed out by the AI assistant still show. Links are only not drawn, never deleted. Handy when there are many links (for example after vector links) and the nodes are hard to see.

### How do I switch between dark and light? {#view.light}
Keywords: light, dark, office, theme
Actions: action:light set:theme
Pick a theme in "Settings → Theme": dark themes have glow and scan lines; light themes (Office, Paper) are clean and suit the workplace. You can also make "Toggle light/dark" a custom button.

### What's the difference between View, Edit, Link and Activate modes? {#view.modes}
Keywords: mode, view, edit, link, activate, V, E, L, A
Switch on the left of the toolbar or with the keyboard:

- **View (V)**: click a node to read it
- **Edit (E)**: click a node to edit it; with a node selected, click an empty cell to pin it there; with nothing selected, click the center cell of a 5×5 block to color it
- **Link (L)**: click two nodes in turn to link them; click a linked pair again to remove the link
- **Activate (A)**: click nodes to toggle activation; Q&A and chat focus on activated nodes

Press Esc or right-click empty space to return to View mode.

### What keyboard shortcuts are there? {#view.keys}
Keywords: shortcuts, keyboard, hotkeys, keys
- V / E / L / A: View / Edit / Link / Activate mode
- P: pin / unpin the selected node
- N / C / D: add a note / code node / document node (D asks for a file first); with a node selected, the new node is placed next to it and linked to it
- Q: add a question node (Q on a question adds a sub-question; see "How do I work through a problem with questions, causes and solutions?")
- H: hide / show links
- Delete: delete the selected node (asks first if it has content; can be undone)
- Ctrl+F: search all tabs
- Ctrl+Z / Ctrl+Y: undo / redo (or ↶ ↷ left of “100%” in the toolbar)
- With a node selected: arrow keys jump to the nearest node in that direction; Enter edits; Backspace returns to the index
- With the right panel collapsed: Backspace opens it
- With nothing selected: ↑↓ move through the index; ← or Enter opens the node
- Space: jump to a random node (avoiding recently visited ones)
- Hold the right button and drag: select several nodes for batch actions (see "Multi-select and batch actions")
- Esc: close the current window; in Edit or Link mode, return to View mode; with a multi-selection, deselect; otherwise collapse the right panel (same as its collapse button; Backspace, the expand button or editing a node opens it again)

### Can I resize dialogs, the settings page and the side panel? {#view.resize}
Keywords: width, height, size, resize, window, side panel, tab menu, manage tabs, right panel, node panel, Q&A, AI assistant, enlarge, collapse toolbar, hide buttons, toolbar too long, preview, preview height, shortcut hints, bottom-right text, hide hints
Yes; double-click any handle to restore the default:

- Chat, overview, settings page, Bring Your Chats: drag the left or right edge to change the width
- Right panel (node and index): drag its left edge to change the width; at least 720 px is left for the canvas
- The tab menu opened from "⋯" in the tab bar: drag its left or right edge to change the width, so long tab names fit
- The preview box at the top of the right panel (previews a node from the index when nothing is selected): drag the handle between it and the index to change its height; taller shows more of the body
- Q&A, AI assistant and the list of notes in Chat: drag the small corner at the top right to change both width and height

When the window is narrow and the toolbar wraps to two rows, Q&A and the AI assistant move up above it.

If the toolbar takes too much room, click **‹** to the right of "AI assistant" to collapse it, leaving only Settings and the AI assistant; click **›** to expand it again. The state is remembered across restarts (keyboard shortcuts keep working).

The shortcut hints at the bottom right can be hidden with the **⌄** button below them (they fade out line by line); click **⌃** to show them again. This is remembered too.

## Nodes {#node}

### How do I add a note? {#node.add}
Keywords: add, node, note, create, shortcut, N, C, D, add from here, right-click, child node, quick link
Actions: action:add
Click "＋ New" in the toolbar and choose what to create:

- **Note**: a regular node (ID N)
- **Code**: a code node (ID C) that shows code in a terminal look
- **Document…**: pick a file to create a document node (ID D)

The new node appears on the map already selected; type its title and content in the panel on the right.

**Quick add and link**:

- Press **N / C / D** on the keyboard to add these three kinds directly (**Q** adds a question node). With a node selected, the new node is placed next to it and linked to it, so you can keep growing a branch
- Right-click a node and choose "**Add a node from here**": adds a note next to it, linked to it, ready for you to type the title

When every node in the tab is pinned, new nodes are pinned to a nearby empty cell too instead of drifting around (see "How do I pin or unpin all nodes at once?").

### How do I edit a node's title and content? {#node.edit}
Keywords: edit, change, title, content
Select the node and click "✎ Edit" in the panel, or double-click the content. In Edit mode (E), clicking a node edits it directly; pressing Enter on a selected node also works. Click "✓ Done" when finished.

### Why do words in the content turn into links? {#node.mention}
Keywords: mention, auto link, reference
When the content contains another node's title (2+ characters, case-insensitive, longest first), it becomes a clickable link; while editing, the nodes you "mention" are listed below. This is only a reference in the text; it doesn't draw a link on the map.

### Can content use Markdown? {#node.markdown}
Keywords: Markdown, format, bold, heading, list, layout
Yes. When reading (in the side panel and note mode), node content shows Markdown as formatting: `# heading`, `**bold**`, `*italic*`, `- list`, `1. numbered`, `> quote`, `` `code` ``, tables and highlights `==text==`. While editing you see the original text.

- Content is still stored as plain text; exports, copies and what the AI reads are the original
- As with AI answers, for safety: HTML isn't run, links show only their text (the address is in the tooltip) and images aren't loaded
- Code nodes don't use Markdown; they're shown as-is in a monospace font

### What is note mode? {#node.notemode}
Keywords: note mode, page, A4, focused reading, writing, long text, contents, highlighter, highlight, mark, select, index view, resize, width
Actions: action:note
Note mode enlarges one note into an A4 page, for reading and writing longer content without distraction. Open it with the "📖 Note mode" custom button (add it to the toolbar in "Settings → Custom buttons" first). It opens the selected node, or the first note in the contents if nothing is selected.

- **Contents on the left**: this tab's nodes, sorted like the side panel's index; click one to turn to it. You can hide it (⟨). The "Index" button next to the heading switches to the **Index view**: nodes arranged as a folder-style tree by their relations (question → cause → solution; other links grow out from above), and rows with children can be collapsed with ▾ (a collapsed row shows how many it hides, like "+3"). The button then reads "Contents"; click it to switch back. Your choice is remembered
- **Both sides can be resized**: drag the right edge of the contents or the left edge of the right column; double-click an edge to restore the default width
- **The page in the middle**: content is laid out as Markdown. Double-click the page or press Enter to edit; click "✓ Done" or press Ctrl+Enter to finish. Edits can be undone (Ctrl+Z) just like in the side panel
- **Highlighter**: select text on the page and click "🖍 Highlight" in the bar that pops up; click a highlight and choose "⌫ Remove highlight" to take it off. Each highlight can be undone (Ctrl+Z). Highlights are stored in the content as `==text==` and also show in the side panel. You can highlight within one paragraph at a time; code, document and chat nodes can't be highlighted
- **Below the page**: sources, related docs, nodes this note mentions, nodes that mention it and linked nodes; click one to turn to it or open the original
- **The tutor at the top right**: ask questions about this note (see "What is the tutor?"); you can also select text on the page and click "💬 Ask the tutor"
- **Function keys at the bottom right**: edit, previous / next, back, copy content, link from here, show on map, delete and leave note mode; change the color above them
- Keyboard: ← → previous / next, Backspace returns to the note you were just reading, Esc leaves
- Switching tabs or locking the tab leaves note mode automatically

### What is the tutor? {#node.tutor}
Keywords: tutor, study companion, Q&A, explain, learn, select, ask, note mode
Actions: action:note
The tutor sits at the top right of note mode and reads the current note with you: ask about anything unclear and it explains and gives examples.

- **Ask about a selection**: select text on the page and click "💬 Ask the tutor"; the passage appears above the input box. Type a question and send it, or just press Enter to have it explain that passage
- **What it can see**: this note's content; the activated nodes if there are any, otherwise the notes linked to this one; and, when "📚 Also search knowledge base" is ticked, your knowledge base (cited passages show their source)
- **It may add its own knowledge**, but says what the note doesn't cover; it must not invent specific numbers, dates or names. Answer quality depends on the AI model's own knowledge
- **It only answers; it doesn't change your vault**: no new nodes or links, and the content isn't edited
- **The chat is saved with this note**: it's still there the next time you open the note, and each note has its own. "Clear chat" deletes the whole chat (can't be undone). It's encrypted with the tab, included in backups, and follows the node when you move it to another tab with the backpack (not when copying). If "Settings → Chat history → Save chat history" is off, it lasts only until you close the app
- Tutor chats don't appear on the Chat page or in the chat history lists
- You can change its role and answer requirements in "Settings → AI prompts → Tutor"
- You can stop an answer midway; if you turn to another note, an answer in progress finishes and is saved to the note it belongs to

### How do I change a node's color? {#node.color}
Keywords: color, colour
While editing, pick one of the 8 colors under "Color", or choose any color with "Custom color".

### How do I delete a node? What if I deleted the wrong one? {#node.delete}
Keywords: delete, remove, undo, mistake
Actions: action:undo
Select the node and press Delete on the keyboard, click "Delete" in the panel, or right-click the node and choose "Delete"; nodes with content ask for confirmation. Press Ctrl+Z (or ↶ in the toolbar) to undo a mistake.

### What are IDs like N-01, C-01, D-01, T-01 and Q-01? {#node.label}
Keywords: ID, N-01, C-01, D-01, T-01, Q-01, type
Each kind of node is numbered separately, starting from 01 in every tab:

- **N**: regular notes (including document overviews and concepts, and cause and solution nodes)
- **C**: code nodes
- **D**: document nodes
- **T**: chat nodes
- **Q**: question nodes (existing questions were renumbered Q-01, Q-02… in creation order when you updated; encrypted tabs can't be changed and keep their old numbers)

IDs are for people to read and for the AI to cite; every node also has a separate unique internal id.

### How do I work through a problem with questions, causes and solutions? {#node.problem}
Keywords: problem solving, question, cause, solution, question mark node, fishbone, tree, flowchart, layout, status, open, solved, dropped, didn't work, sub-question, Q
Three kinds of nodes are made for breaking a problem down:

- **❓ Question**: shows a block-style "?" in the middle and is numbered like **Q-01** (its own series). Press **Q** to add one (Q on a question adds a sub-question)
- **Cause**: shows a block-style "!"; it can have deeper causes of its own
- **Solution**: shows "➜"

Right-click a question and, below "Add a node from here", you get **Add a sub-question / Add a cause / Add a solution**; right-click a cause for **Add a deeper cause / Add a solution**. The new node is placed next to it and linked with the right relation, drawn with an arrow: cause → question, solution → question, sub-question → bigger question.

**Status**: select a question or solution and switch it under "Status" in the panel (or from the right-click menu):

- Question: Open (?), In progress (…), Solved (✓), Dropped (✕, the node fades)
- Solution: Untried (➜), Adopted (★), Didn't work (✕, the node fades and its name is struck through)

Failed attempts stay on the map, so later you can see what was already tried. Every status change can be undone with Ctrl+Z.

**Layout**: right-click a question node:

- **Arrange as fishbone** (find causes): the question is the head; causes become bones alternating above and below to the left, each bone's deeper causes sit beside it; sub-questions are bones too, and solutions go to the right of the head
- **Arrange as tree** (break it down): the question is at the top; causes, sub-questions and solutions go down level by level

Arranged nodes are pinned to the grid, the question stays where it was, and the view moves so the whole diagram is visible. Only nodes linked with "Is a cause of / Solves / Is a sub-question of" are arranged; ordinary "Related" links don't count. Each arrangement is one undo step, so Ctrl+Z undoes it.

After arranging, new causes, sub-questions or solutions you add from these nodes go into a nearby free spot and are pinned, **without moving anything already arranged**; arrange again whenever you want to tidy up.

**Let the AI grow the problem map in a chat**: open "Chat", choose the "⚠ Problem solving" mode and check "✨ Build graph while chatting". Describe your problem; the AI works through causes and solutions with you while growing them into question, cause and solution nodes linked with the right relations, and updates the status when you say "tried it, didn't work" or "solved". Every reply the AI sees this tab's current problem map (types, status, relations), so it keeps building on it instead of duplicating it.

- Also check "Write directly" to skip drafts and write onto the map while it answers. A new main question is pinned near the center of the view, and causes and solutions that grow from it go into nearby free spots and are pinned, **without moving existing nodes**; each reply is one undo step
- Without "Write directly" you get ordinary drafts, which keep their types and relations when you add them with [+] in the index on the right
- The AI can only add nodes, extend content and change status; it never deletes nodes

To tidy it into a fishbone or tree, right-click the main question and arrange it.

**Ask the AI assistant**: you can also tell the AI assistant "Build a fishbone analyzing why the project is late", "Mark Q-01 as solved" or "Lay out Q-01 as a tree"; it lists step buttons for adding questions, causes and solutions, changing status and laying out (see "Can the AI assistant change the map for me?").

### What is a document node? Why can't I edit it? {#node.file}
Keywords: document node, file, attachment, D-01
A document node is a file itself (e.g. a PDF or Word file); its content can't be edited in the app. Create one with toolbar "＋ New" → "Document…", or choose "Create document node" when attaching a file in Chat. When Q&A or chat uses it, the file's content is read as reference material. The node panel's AI area has "Ask" (questions about this document) and "Suggest links", but not "Fill in content" (the content is the file and can't be changed). If the file is moved or deleted, the panel says the file can't be found.

### What is a chat node? {#node.chat}
Keywords: chat node, 💬, T-01, original chat, read chat, speech bubble
A chat node (drawn as a 💬 speech bubble) stands for one chat history in the tab. Double-click it to open the "original chat" window and read the whole chat in order:

- Search within the chat; Enter / ▼ jumps to the next matching message, Shift+Enter / ▲ to the previous one
- To continue the chat, click "Open in Chat"; it switches to the chat's tab
- The window is read-only. A concept's "Message N" source and an overview node's doc also open this window and scroll to that message

To create them, check "Create a chat node for each chat" when moving chats (on by default; when organizing too, each sits next to its overview, which links to it), or check chats in "Settings → Chat history" and click "Create chat nodes". A chat has at most one chat node per tab; chats that already have one are skipped.

A chat node doesn't store its own copy of the chat; it only points to the chat history, so encryption, export and deleting the tab all follow the chat history. Its content can't be edited in the node panel (title, color and position can). Q&A and Chat read the chat's text when they use it, and the panel's AI "Ask" tab asks about this chat. If the chat is deleted, the node stays and the panel says the chat is missing.

### What is a code node? {#node.code}
Keywords: code, snippet, C-01, syntax highlighting, colors, color scheme, Monokai, Dracula, Nord, GitHub, line count, character count
A code node shows a piece of code in a terminal-style look, with keywords, strings, comments, numbers and so on colored by language (syntax highlighting; code blocks in Chat work the same way). If the content starts with a marker like ```python it uses that language; otherwise the language is detected automatically. Pick the colors in Settings → Appearance → Code colors: Follow theme (default, uses the interface theme's colors), Monokai, Dracula, Nord (dark background), GitHub (light background), or No colors. Changes apply right away.

The line above the code shows the language on the left (e.g. PYTHON) and the **line and character counts** on the right (e.g. "12 lines · 312 chars"). Only the code itself counts: the opening ```python and closing ``` don't, and neither do trailing blank lines or line breaks; each CJK character counts as 1.

To create one:

- Toolbar "＋ New" → "Code", then paste the code into its content
- In Chat, click "＋ Code node" on a code block in the AI's answer; it is linked automatically to the notes that answer cited
- Set the chat mode to Code and turn on "Build while chatting": every code block in an answer becomes a code node automatically (titled from the sentence before the block, linked to up to 3 notes the answer cited). Without "Write directly" they're drafts you add with [+] in the index on the right; with it they're written straight away. One-line blocks (like install commands) and code that already exists as a code node in the tab are skipped

### How do I copy a node's content? {#node.copy}
Keywords: copy, content, clipboard
Select the node and click "⧉ Copy" in the panel. To copy many nodes at once, check them in the Overview and click "⧉ Copy".

### What can I put under DOCS? {#node.docs}
Keywords: docs, URL, path, file, folder, link, attachment
Paste a URL or the path of a local file or folder into DOCS in the node panel; click it to open.

- Use "name|path" to set a display name
- Add `#page=3` to a PDF path to open the built-in viewer at that page
- Only the path is stored: if the file is moved, renamed or deleted it can't be opened, and clicking it tells you which file is missing; remove the attachment and add it again from the new location. The File manager's attachments list marks missing files

### What are SOURCES? How do I get back to the original? {#node.cite}
Keywords: source, citation, page, original, reference
Nodes created by the AI carry sources, such as a PDF page, a slide number or a chat message number. Click a source to open the original:

- PDFs open in the built-in viewer at that page; if there is a quoted excerpt, it is highlighted
- Chat sources open that chat and scroll to the message

If the source file can't be found, you'll be asked to set its location again.

### How does the built-in PDF viewer work? {#node.pdf}
Keywords: PDF, viewer, page, zoom
Clicking a PDF source or doc opens the built-in viewer: ← → turn pages; you can zoom in, zoom out and fit to width; Esc closes it. Quoted excerpts are highlighted on the page; if the text can't be found (some PDFs lay out text differently), use the page number.

### What are CREATED and LINKS? {#node.meta}
Keywords: created, link count
The bottom of the panel shows when the node was created and how many links it has; the link count also decides the node's rank (TOP5% etc.).

## Links and relationships {#link}

### How do I link two nodes? {#link.add}
Keywords: link, connect, relationship, create link
Two ways:

- Press L for Link mode and click two nodes in turn; the first node stays locked so you can link the next one; click empty space to release it
- Click "⌁ Link from here" in the node panel (or the right-click menu), then click another node

### How do I remove a link? {#link.remove}
Keywords: remove link, delete link, disconnect
In Link mode, click the two linked nodes in turn to remove the link. Ctrl+Z undoes it.

### How do I remove all links at once? {#link.removeAll}
Keywords: remove all links, delete all links, clear connections, disconnect all, relink
Actions: action:unlinkAll
In "More → This tab", choose "Remove all links" and confirm to remove every link in the tab; the nodes stay (the links' sources go with them). It's one undo step, so Ctrl+Z undoes it. Useful before reorganizing relationships or letting the AI find them again.

### What do arrows on links mean? How do I change a relation type? {#link.type}
Keywords: arrow, direction, type, relation type, is a cause of, solves, sub-question, reverse direction, change link
Ordinary links ("Related") have no direction and are drawn as plain lines. **Directed relations get an arrow at the end**:

- **Is a cause of**: cause → question (or deeper cause → the cause above it)
- **Solves**: solution → question
- **Is a sub-question of**: sub-question → bigger question
- **Next**: the path from chat organizing (previous → next)

**Changing the type**: in View mode, right-click a link and pick the new type. For a directed type the direction is chosen from the two nodes' kinds (a cause always points at the question); if it's the wrong way round, choose "Reverse direction". The same menu can also "Remove link". Everything can be undone with Ctrl+Z.

### How do AI link suggestions work? {#link.suggest}
Keywords: suggest links, AI links, automatic, recommend
Actions: set:ai
In the node panel's AI area, choose "Links" and click "Analyze". The AI picks related nodes that aren't linked yet, each with a short reason; add them one by one with "＋ Link" or click "Add all" (undoable). Turn on "Auto-suggest links" in "Settings → AI features → Link suggestions" to analyze automatically after you edit a node. Suggestions and reasons are not saved.

### How do I link similar nodes in one click? (Vector links) {#link.vector}
Keywords: vector links, one-click links, similar, auto link, embedding, embedding model, many nodes, chat nodes
Actions: action:vecLink
Choose "🧭 Vector links" in "More" (or put it on a custom button). The embedding model set in Personal knowledge base (e.g. bge-m3) measures how alike nodes are and links the closest ones:

- **At most N links per node** (1–10, default 3) and **minimum similarity** (default 0.70); the closest pairs go first, as long as neither end is full
- "Calculate" turns the nodes into vectors and compares them, then a **preview** shows how many links will be created and which nodes get them, with the most similar pairs and pairs near the threshold; changing the settings re-picks right away without recalculating
- "Create" adds them as one undo step (Ctrl+Z). Existing links aren't duplicated
- No chat model and no reasons: each link records the AI as creator, the embedding model and the similarity (its note reads "Vector similarity 0.83")
- Score ranges differ by embedding model (bge-m3 is roughly 0.6–0.9); calculate once and tune the threshold with the preview
- When AI layout groups by "Vector similarity", its preview also offers "Also link similar nodes after applying" (using these settings)
- Choose an embedding model in Settings → Personal knowledge base first. Vectors are kept in memory only, so recalculating in the same session is faster; they aren't saved to the vault

## Layout: pinning and blocks {#layout}

### How do I pin a node in place? {#layout.pin}
Keywords: pin, fix, grid, position, P
- Select a node and press P to pin / unpin it
- In Edit mode, select a node and click any empty cell; the node is pinned at the center of that cell
- Drag a pinned node to move it
Pinned nodes aren't pushed around by other nodes.

### How do I pin or unpin all nodes at once? {#layout.pinAll}
Keywords: pin all, unpin all, release, all
Actions: action:pinAll
Choose "Pin all" under "More"; nodes are spread to nearby empty cells so they don't overlap. When everything is pinned, the same item becomes "Unpin all" so nodes can move freely again.

While everything is pinned, nodes you add afterwards (＋ New, N / C / D, Add a node from here) are pinned to a nearby empty cell as well; as soon as any node is unpinned, new nodes move freely as usual. This keeps a tidy layout from being disturbed by new nodes.

### What is block coloring? {#layout.zone}
Keywords: block, color, zone, 5×5, group
The canvas is divided into blocks of 5×5 cells. In Edit mode with nothing selected, click the center cell of a block to color it (8 colors) or clear its color. Colored blocks pull their nodes toward the center and keep them out of neighboring blocks of a different color, which is handy for grouping.

### How do I clear all block colors at once? {#layout.clearZones}
Keywords: remove page background, clear background, block colors, clear colors, all blocks
Actions: action:clearZones
In "More → This tab", choose "Remove page background" to clear the colors of every block in the tab (for example blocks colored by AI layout); nodes and links stay put. Ctrl+Z undoes it.

## Activation and focus {#focus}

### What does "activate" do? {#focus.what}
Keywords: activate, focus, scope, Q&A scope
Activated nodes are what you want the AI to focus on: Q&A, chat and AI content completion use them as the main reference when there are any.

### How do I activate nodes? {#focus.how}
Keywords: activate, Ctrl, box select, Shift, multi-select
- Press A for Activate mode and click nodes to toggle them
- Ctrl+click a node
- Shift+drag to box-select
- "⚡ Activate" in the node panel or right-click menu
- Check several nodes in the Overview and click "⚡ Activate"

### How do I clear all activation? {#focus.clear}
Keywords: clear activation, deactivate
Actions: action:clearActive
Click "Clear activation" next to the scope in the Q&A panel, or assign "Clear activation" to a custom button.

## Multi-select and batch actions {#pick}

### How do I select many nodes and change them at once? {#pick.how}
Keywords: multi-select, box select, right-click, drag, batch, bulk, all at once, move together, recolor, delete many, select several, deactivate, move to, move into zone, arrange
**Hold the right mouse button and drag** on the canvas; the nodes inside the box are selected (you can also select by conditions with "⛃ Filter" in the toolbar, or check them in the Overview) (a solid red ring with a ✓ at the top left; green instead when the theme's main color is reddish, so it stands out from the theme). Hold Ctrl or Shift while right-dragging to add more nodes to the selection. A right-click without dragging still opens the node's context menu.

When nodes are selected, a batch toolbar appears at the top:

- Color swatches: change all selected nodes to that color
- 📌 Pin: pin them to nearby empty cells (they won't overlap); "Unpin" does the opposite
- ⚡ Activate: add them to the active set (the focus for Q&A and chat); "Deactivate" removes them from it
- ⇲ Move to…: then click a spot on the canvas; the selected nodes are arranged there in a grid and pinned. Click inside a colored zone to center them in it. Right-click or Esc cancels
- 🎒 Copy / 🎒 Move: put them in the backpack to take to another tab (see the next question)
- ✕ Delete: asks first, then deletes
- Deselect (or press Esc)

Drag any selected node with the left button and the whole group moves together. Each batch action is one step you can undo with Ctrl+Z.

Selection and "activation" are separate: the selection is only what batch actions apply to and doesn't affect AI; to focus AI on these nodes, press "⚡ Activate" in the toolbar. Shift + left-drag still box-selects for activation (handy on a touchpad). The selection is cleared when you switch tabs.

### How do I select nodes by conditions? (Filter) {#pick.filter}
Keywords: filter, conditions, select by, ID range, N-100, link count, isolated nodes, no links, by color, by type, keyword, bulk select
Press "⛃ Filter" to the right of "100%" in the toolbar, set the conditions and press "Select matches". The matching nodes in this tab are selected (just like a right-drag box), so you can recolor, pin, move, put in the backpack or delete them with the batch toolbar at the top.

Available conditions (all must match; empty ones don't limit):

- Keyword: title, content or ID
- Type: note (N), code (C), file (D), chat (T)
- ID range: for N-100 to N-199 enter 100 and 199 (each type is numbered separately, so pick the type first)
- Links: set the maximum to 0 for isolated nodes with no links
- Content length, color, creator (you or AI), pinned, has sources, active, creation date

The panel shows how many match as you type. "Add to selection" keeps your current selection and adds the matches. Conditions stay until you close the app; "Clear filters" resets them.

### How do I move or copy nodes to another tab? (Backpack) {#pick.backpack}
Keywords: backpack, move to another tab, copy to another tab, across tabs, carry, hold, transfer nodes
The backpack holds nodes while you go to another tab:

1. Select nodes (right-drag a box, or check them in the Overview) and press "🎒 Copy" or "🎒 Move" in the batch toolbar. A "🎒 count" button appears at the top left
2. Switch to the tab you want, click "🎒" to open the backpack, press "Drop in this tab…", then click a spot on the canvas
3. The dropped nodes stay selected so you can keep adjusting them with the batch toolbar

- **Copy**: the originals stay; the new tab gets a copy
- **Move**: the originals leave their tab only at the moment you drop them; until then nothing changes, so the backpack is never the only place your data lives
- Click "Copy / Move" on any item to switch it, or ✕ to take it out (the original is not affected)
- Links between nodes you carry together come along; links to nodes that stay behind don't (with Move, those links are cut)
- Related files and sources come along; if the new tab already has the same file, it's shared. Sources from a chat ("message N") point to the chat in the old tab, which doesn't move, so they may no longer open
- Nodes get new IDs in the new tab (for example N-03 becomes N-17); if a moved node was saved to the personal knowledge base, its entry follows the new node
- Nodes in a password-protected tab can't go into the backpack, and backpack nodes can't be dropped into a protected tab
- Undo: dropping is one step in the target tab; with Move, the old tab also gets a step "Move to …", so press Ctrl+Z in each tab
- The backpack lives in memory only and **empties when you close the app**; if it isn't empty, you're asked before the app closes

## Tabs {#tab}

### What is a tab? {#tab.what}
Keywords: tab, manage, organize
Each tab is an independent map with its own nodes, view and chat history. Tabs are also the unit of management: locking, encryption and deletion work per tab; a node belongs to exactly one tab.

### How do I add a tab? {#tab.new}
Keywords: new tab, blank, create tab
Actions: action:newTab
Click "＋" at the right end of the tab bar and choose:

- Blank map
- Encrypted blank map (requires a password first)
- From a document (AI organizes it into a map)
- Bring Your Chats (chats from other AIs)
- Import JSON (a single map added as a new tab)

### How do I rename or reorder tabs? {#tab.rename}
Keywords: rename, reorder, move up, move down
Double-click a tab's name to rename it (up to 24 characters). Click "⋯" on the tab bar to open tab management; each tab has move up (↑), move down (↓), rename (✎), duplicate (⧉), lock (🔒) and delete (✕) buttons. Right-clicking a tab also offers rename, duplicate, authorize AI to operate, lock and delete.

### What is the tab manager? {#tab.manager}
Keywords: tab manager, tab list, all tabs, node count, link count, characters, size, storage, created date, last edited, bulk, batch, delete several tabs, organize tabs, encrypt several tabs, remove encryption, merge tabs, merge, combine, remove duplicate nodes
Actions: action:tabManager
See every tab's size at a glance and tidy them up in bulk. Open it from the bottom of the tab bar's "＋" menu, the bottom of the "⋯" tab menu, or a custom button.

- One row per tab: nodes, links, characters (node titles and content), size (text of nodes, link notes and chats, plus files copied into the vault), created date, and last edited (the latest change to a node, link or chat in the tab); the header shows totals for all tabs
- Click a column name to sort, click again to reverse; "Order" goes back to the tab bar order. Filter by tab name at the top
- **Double-click** a row to open that tab (or click ↗ once); ✎ renames it
- Click a row (or its checkbox) to check it; check several tabs to act on them together: **Duplicate**, **Move to front**, **Authorize AI** / **Revoke**, **Encrypt** / **Remove encryption**, **Delete**. Deleting asks first and shows how many nodes are inside; at least 1 tab must remain; protected tabs can't be duplicated
- Encrypting or removing encryption asks for the password only once (set one first in "Password & lock"); tabs already protected, or not encrypted, are skipped. Removing encryption asks first, and the content is saved back as plain text
- **Merge tabs**: pick two or more tabs and click "Merge tabs", then set in the small window:
  - The new tab's name (defaults to "A＋B")
  - **Remove identical nodes** (on by default): nodes of the same type with the same title (ignoring case and extra spaces) are kept once; differing bodies are appended and links, attachments and citations move over. Document and chat nodes aren't compared
  - **Layout after merging**: "Grid" by default (no grouping, neatly in a grid), or center, spiral, tree, layers, or "Keep positions" (each tab as a block side by side, with its block colors). After rearranging, Ctrl+Z goes back to side by side
  - Click "Merge" to see the progress: how many nodes were compared, duplicates found and removed, arranging, done and how long it took. "Done" closes the window and opens the new tab
  - **The original tabs are kept**; the result is a new tab at the end. Nodes, links, attachments, citations and chats come along, node labels are renumbered, and attachments to the same external file become one. Protected tabs must have their encryption removed first

Locked tabs show only their name and created date, not content stats (so their size isn't revealed); unlock them to see the numbers.

### What is the file manager? {#library}
Keywords: file manager, data manager, all data, all nodes, across tabs, storage, disk space, missing files, broken attachments, partial export, export some tabs, export selected tabs, document nodes, code nodes, attachment list, chat list, find files, bulk delete, hub
Actions: action:library
One place that lists the data from **every tab**. Open it from the "Backup" section of the "⋯" menu at the top right, the tab bar's "⋯" tab menu, or a custom button.

- **Categories on the left**: All, Notes, Documents (document nodes), Code (code nodes), Chats (chat histories), Attachments (files, folders and URLs attached to nodes). Each shows how many items it has
- **The list**: name (with labels like N-01, C-01, D-01), tab, content (characters of the body for nodes, messages for chats, the file size for attachments, marked "⚠ Missing" when the file can't be found and "Folder" for folders), created date and last edited. Click a column name to sort, again to reverse; filter by name, label, path or tab name above, or show a single tab
- **Double-click** a row to open it: nodes and attachments switch to that tab and select the node; chats open the read-only original chat. An attachment's 📂 opens the file or URL directly
- Click rows to pick them and **delete** nodes and chats in bulk. You're asked first; it can't be undone and the undo history of those tabs is cleared. Attachments aren't deleted here — remove them in the node panel
- When some attachments point to files that can't be found (moved, renamed or deleted), "Only missing files" appears above the list
- **Other managers**: the tab manager and knowledge base manager open their own windows; "Storage" shows how big the vault folder is (database, automatic backups, copied-in files; you can open the folder) and the total size of attachment files; "Import & export" exports the whole vault, **only the tabs you tick**, or imports JSON. An export of selected tabs doesn't include the knowledge base and is always added as new tabs when imported (every record gets a new id, so importing it back into the same vault doesn't clash with the originals); it never replaces what you have

Chat nodes (T-01) aren't listed separately; the chat they point to is under "Chats". **Locked tabs aren't listed at all**, not even how many items they have; unlock them to see their data. The window only lists existing data in a different way and doesn't change the data format.

### How do I duplicate a tab? {#tab.duplicate}
Keywords: duplicate tab, copy tab, backup tab, clone
Actions: action:dupTab
Right-click the tab and choose "Duplicate as new tab", or click ⧉ in tab management ("⋯"). The new tab is named "name (backup)" and placed to the right of the original. It's a full copy of the nodes, links, sources, attachments and block colors; **chat history isn't copied** (chats belong to the original tab).

It's useful before big changes, such as letting the AI auto-process the tab. Encrypted tabs can't be duplicated yet, because the copy wouldn't be encrypted.

### Why do I only see 5 tabs? {#tab.more}
Keywords: too many tabs, hidden, other tabs, ⋯
The tab bar shows the first 5 tabs; the rest are under "⋯ more". Move a frequently used tab up to show it.

### How do I delete a tab? {#tab.delete}
Keywords: delete tab, remove tab
In tab management ("⋯" on the tab bar), click that tab's ✕. Deleting a tab also deletes its nodes and chat history and **cannot be undone**. At least one tab must remain. Encrypted tabs **always need the password** to be deleted, even while unlocked, so nobody can delete them while you're away; with the right password, a locked encrypted tab can be deleted without unlocking it first.

### How do I clear all nodes in this tab? {#tab.clear}
Keywords: clear page, empty, delete all
Actions: action:clearPage action:undo
Choose "Clear page" under "More" and confirm to delete every node in this tab; Ctrl+Z undoes it.

### How many steps can I undo and redo? {#tab.undo}
Keywords: undo, redo, Ctrl+Z, Ctrl+Y, step back
Actions: action:undo action:redo
Each tab keeps its own history of up to 60 steps; Ctrl+Z undoes and Ctrl+Y redoes, or use ↶ ↷ left of “100%” in the toolbar. The history isn't saved and is cleared when the app closes. Adding AI drafts, or organizing one chat, counts as one step.

## Search and browsing {#find}

### How do I search my notes? {#find.search}
Keywords: search, find, Ctrl+F, keyword
Actions: action:search
Press Ctrl+F or click "Search" in the toolbar. It searches the titles, content, doc names and paths of all tabs, ranked by relevance (up to 60 results). ↑↓ to choose, Enter to go there (it switches tabs and flies to the node).

### Why can't search find content in locked tabs? {#find.locked}
Keywords: not found, locked, encrypted
Locked tabs are encrypted, so search skips them. Unlock the tab to search it.

### How do I sort the index? {#find.index}
Keywords: index, sort, A–Z, link count, creation order
The index in the side panel sorts by "Links", "Created" or "A–Z" (letters and digits first, then Chinese); click again to switch ascending / descending. Hover an item to preview it.

### What is the Overview? {#find.overview}
Keywords: overview, list, batch, all nodes, filter
Actions: action:overview
The Overview lists every node in this tab so you can read and edit titles and content directly:

- Filter by title, content or ID; sort by links, creation order, A–Z or length
- Check several nodes to copy, activate, deactivate or delete them together. Checked nodes are the map's multi-selection: press "Work on the map ↗" to close the Overview and use the batch toolbar at the top to recolor, pin or move them (see "Multi-select and batch actions")
- Generate content with AI for nodes that have none; short AI-grown nodes are marked "Short" and can be filled in one go
- "🎨 AI layout" groups, colors and arranges nodes by content, or just tidies up the nodes
- "◎ Show on map" flies to the node

### Can I collapse the side panel? {#find.panel}
Keywords: panel, collapse, expand, sidebar
Yes. The collapse button at the top of the panel hides it; "⟨ Panel" on the right edge brings it back.

## AI model setup {#ai}

### Can I use the app without AI? How do I turn AI off? {#ai.off}
Keywords: turn off AI, no AI, disable AI, notes only, privacy, nothing sent, offline
Actions: action:aiOff set:ai
Yes. Turn on "🚫 Turn off AI" at the top of "Settings → AI model", or put "Turn AI off / on" on a custom button to switch with one click.

- **No AI requests are sent at all**: not for chat, Ask or link suggestions, and not for the knowledge base's embedding model (indexing, search) or reading model lists. The moment you turn it on, AI requests in progress (for example AI automation, or the tutor answering) are stopped
- **AI features are hidden**: Ask and Chat on the toolbar, the AI area in the node panel, "Fill short content" in the Overview, AI automation, document analysis, auto-organize files and vector links in the "More" menu, and custom buttons set to these; the tutor in note mode is paused (earlier chats are kept)
- **Still available**: every note feature, note mode, highlights, search, "just tidy up" in AI layout, Bring Your Chats (without AI organizing), and importing and managing the knowledge base (it just isn't indexed or searchable)
- **The AI assistant** only searches the help and lists the most related entries
- "🚫 AI·OFF" appears at the top right; click it to open "Settings → AI model"
- Your AI settings (service, model, key) are kept and come back when you switch this off. It's a setting for this computer and isn't included in backups

### How do I set up AI? {#ai.setup}
Keywords: set up AI, model, connect, service
Actions: action:aiSettings set:ai
In "Settings → AI model":

1. Pick a service: Ollama (local), LM Studio (local) or an online service (OpenAI-compatible)
2. Check the address and pick a model from the list (or type its name)
3. For an online service, paste the API key and click "Save"
4. Click "Test connection" to check that the model responds

### Should I use a local model or an online service? {#ai.local}
Keywords: local, online, Ollama, LM Studio, OpenAI, privacy, cost
- **Local** (Ollama, LM Studio): the model runs on your computer, notes never leave it, and it's free; but it needs a capable computer and small models are less reliable
- **Online** (OpenAI-compatible API): usually better quality and speed; but note content is sent to the provider, and you pay their prices

Use a local model for sensitive data.

### How do I connect Ollama? {#ai.use.ollama}
Keywords: Ollama, install, download model, connect, 11434, guide, how to
Actions: set:ai
1. Download and install from ollama.com; it runs in the background
2. Download a model in a terminal, e.g. `ollama pull qwen3:8b` (bigger models are smarter but use more video memory)
3. In Settings → AI model, choose **Ollama**, keep the default address `http://localhost:11434`, pick a model and press Test connection

- **Context**: the app sets it on every request; choose it here (8192 recommended)
- **Thinking**: off by default (much faster); to turn it on, tick Think in the AI parameters under AI prompts
- **Embedding model for Personal knowledge base**: `ollama pull bge-m3`, then pick it in Settings → Personal knowledge base
- No models listed: see "Ollama shows no models. What now?"

### How do I connect LM Studio? {#ai.use.lmstudio}
Keywords: LM Studio, install, load model, local server, 1234, guide, how to
Actions: set:ai
1. Download and install from lmstudio.ai, then search for and download a model in it
2. Load the model (the **context length** and parallel count are set when loading) and start the local server on the Developer page
3. In Settings → AI model, choose **LM Studio**, keep the default address `http://localhost:1234/v1`, pick a model and press Test connection

- **Context**: the app reads the value LM Studio loaded (it can't be changed here); reload the model in LM Studio to change it
- **Thinking**: with Think unticked, the app sends `reasoning_effort: none` to turn thinking off
- **Embedding model for Personal knowledge base**: download `text-embedding-bge-m3` (or nomic-embed) in LM Studio, then choose LM Studio and that model in Settings → Personal knowledge base
- Servers like vLLM and llama.cpp use this slot too; see the next question

### How do I connect vLLM, llama.cpp or another local server? {#ai.use.server}
Keywords: vLLM, llama.cpp, llama-server, OpenAI compatible, local server, 8000, 8080, self-hosted, guide
Actions: set:ai
These servers offer an OpenAI-compatible API, so **use the LM Studio slot** (no key needed; data stays on your computer):

- **vLLM** (needs Linux, or WSL2 on Windows): `vllm serve <model> --port 8000 --max-model-len 16384`, address `http://localhost:8000/v1`
- **llama.cpp**: `llama-server -m model.gguf -c 16384 --port 8080`, address `http://localhost:8080/v1`

After changing the address, pick the model from the list (the names the server reports) and press Test connection. Current limits:

- The **context** field can't be read (it uses an LM Studio-only endpoint), so it shows "Can't read LM Studio's load settings" and keeps the last value (8192 by default). Everything works; long documents are just split into smaller pieces
- **Thinking**: the `reasoning_effort: none` the app sends may be ignored, so models like Qwen3 may think every time (slower). The simplest fix is a non-thinking (Instruct) model; or turn thinking off by default when starting the server (newer vLLM has `--default-chat-template-kwargs '{"enable_thinking": false}'`, newer llama.cpp has `--reasoning-budget 0`; check each project's docs for the exact flags)
- **Embedding model for Personal knowledge base**: a server usually runs one model, and choosing LM Studio for the knowledge base uses the same address as chat. Use Ollama for embeddings (`ollama pull bge-m3`); or run a separate embedding server with an API key (vLLM's `--api-key`), choose Online service for the knowledge base and enter its own address

### How do I connect an online service (OpenAI, DeepSeek, OpenRouter, Gemini…)? {#ai.use.online}
Keywords: online service, OpenAI, DeepSeek, OpenRouter, Gemini, Groq, API, key, address, base URL, guide
Actions: set:ai
In Settings → AI model, choose **Online service**, enter the address, paste the API key and press Save, pick a model and press Test connection. Any OpenAI-compatible API works. Common addresses:

- OpenAI: `https://api.openai.com/v1`
- DeepSeek: `https://api.deepseek.com/v1`
- OpenRouter (one key for many providers' models): `https://openrouter.ai/api/v1`
- Google Gemini: `https://generativelanguage.googleapis.com/v1beta/openai`
- Groq: `https://api.groq.com/openai/v1`

Check each provider's docs for the current address and model names (they change). The key is stored in Windows Credential Manager; see "Where is the API key stored? Is it safe?".

- **Context** is decided by the service; nothing to set
- **Cost and speed**: token usage shows what you used; Parallel, RPM and TPM speed things up and keep you within the service's limits
- **Privacy**: note content sent for analysis goes to the provider; use a local model for sensitive data
- **Embedding model for Personal knowledge base**: choose Online service in Settings → Personal knowledge base; use the same provider as chat (e.g. OpenAI's `text-embedding-3-small`) or set a separate address and key (some services, like DeepSeek, have no embedding models)

### Ollama shows no models. What now? {#ai.ollama}
Keywords: Ollama, can't connect, no models
Actions: set:ai
1. Make sure Ollama is running (default address `http://localhost:11434`)
2. Make sure you have downloaded a model (e.g. run `ollama pull` with the model name in a terminal)
3. Click "Reload the model list" in "Settings → AI model"
For LM Studio, start its local server in its own interface first (default `http://localhost:1234/v1`).

### Where is the API key stored? Is it safe? {#ai.key}
Keywords: API key, key, secret, security, Credential Manager
Actions: set:ai
The key is stored in Windows Credential Manager; it is never written to any settings file and never included in exported backups. The settings page only shows that a key is saved; type a new one to replace it, or delete it when no longer needed.

### What context size should I use? {#ai.ctx}
Keywords: context, length, memory, 8192
Actions: set:ai
Context is how much the model reads at once; 8192 is recommended. Higher values handle longer documents in one go but need more memory and are slower; lower it if you run out of memory or calls keep failing.

- **Ollama**: the app sends this with every request, so the value set here is used
- **LM Studio**: the context is set when LM Studio loads the model, and the app can't change it. The settings page reads and shows the context LM Studio loaded (it can't be edited there); the app uses it for document analysis section size and how much content it can attach. To change it, reload the model in LM Studio. If it can't be read (LM Studio isn't running, or the model name doesn't match), the last value read is used
- Online services decide it themselves; nothing to set

### Ollama models use a lot of graphics memory. Can they use less? (text-only version) {#ai.textOnly}
Keywords: graphics memory, VRAM, text-only, images, mmproj, heavy, slow
Actions: set:ai
Some models (such as Qwen3.5) include an image part that Ollama loads along with the model, taking about 1 GB more graphics memory even if you never send images. When you pick such an Ollama model in "Settings → AI model", "Create and use the text-only version" appears under the context length: it builds a version without the image part from the same model file (name ending in -text), sharing the file with no extra disk space, and switches to it.

- The text-only version can't analyze images or the picture pages of scanned PDFs; switch back to the original model for those
- Measured with Qwen3.5 9B at a 16K context: about 6.8 GB → 5.4 GB
- Context length matters little for these models (16K → 32K adds about 0.6 GB)

### "Test connection" fails. What do I do? {#ai.test}
Keywords: test connection, failed, error, timeout, no response
Actions: set:ai
- The first call may need to load the model; try again
- Local services: make sure the program is running, the address is right and the model is downloaded
- Online services: check the key, your account balance and the model name
- If the model responds but not as expected, it may be too small; try a bigger model

Common error messages:
- "Can't connect to…": the service isn't running, or the address is wrong
- "Model … not found": the model name is wrong, or it isn't downloaded locally
- "This AI service address wasn't found (HTTP 404)": the address path is wrong; OpenAI-compatible services usually end in `/v1`
- "The API key is wrong or lacks permission": save the key again
- "Out of balance": top up or check your plan on the service's website
- "Too many requests or quota used up": try again later, or lower requests per minute in the AI settings
- "The AI didn't respond for 4 minutes and timed out": the model is too large, the content too long, or the service is stuck. No AI request (batch features such as document analysis and evolve included) times out while text is still arriving; only 4 minutes with nothing received counts
- "The answer hit the length limit and was cut off": the model's context length is too small for the question plus the answer. Raise the context length in the AI settings (local models use a bit more graphics memory), or process less at a time; in chat you can also ask the AI to continue

### Should I tune the AI parameters (Temperature, Think…)? {#ai.params}
Keywords: parameters, Temperature, Top P, Top K, Think, reasoning
Actions: set:prompts
Usually not. Each feature's tab in "Settings → AI prompts" has "AI parameters"; only parameters with "Use" checked are sent, the rest use the app's defaults.

- Higher Temperature means more variety; lower means more consistent
- Think makes the model reason before answering; it's much slower. Ollama and LM Studio have the switch, and thinking is off unless you tick it (LM Studio is sent `reasoning_effort: none`); online services have no switch and use the service's default
- Features that need a fixed output format (document analysis, link suggestions…) easily break with a high Temperature or Think on

### Can I edit the AI prompts? {#ai.prompts}
Keywords: prompts, role, rules, restore
Actions: set:prompts
Yes, in "Settings → AI prompts". Changes apply immediately; each language is set separately; clearing a prompt restores the default, and "Restore all defaults" resets everything. Sections marked as defining the output format will break the feature if edited wrongly; `{parameters}` are filled in by the app and must be kept.

### How do I see how many tokens the AI used? {#ai.usage}
Keywords: token, usage, statistics, consumption, cost
Actions: set:ai
"📊 Token usage" at the bottom of "Settings → AI model": view today, 7 days, 30 days or all, with daily input/output bars and breakdowns by model and by feature. Ollama, LM Studio and online services are **counted separately**, by which section of the settings page you set them up in, not by address: a local inference engine like Strata set up under "Online service (OpenAI-compatible)" counts as an online service and is labeled "Local (127.0.0.1:8080)" (local ones cost nothing); LM Studio on another port or another computer still counts as LM Studio (records from before 2026-10-09 don't say which section, so local OpenAI-compatible services count as LM Studio there). Online services show the provider (DeepSeek, OpenAI, Google Gemini…; hover to see the address), so you can tell them apart when you try several: by default the top shows only the service selected above (it follows when you switch services), or click "All" for the total; when one kind has two or more sources (e.g. two different online services), they're split further below. The by-model list notes each model's source. Values marked "≈" are estimated from character counts because the service didn't report tokens. The record is kept only on this computer (not in the vault or backups) and can be cleared.

### Why doesn't the usage view show cost? {#ai.cost}
Keywords: cost, price, money, how much
It deliberately counts tokens only: prices differ between providers and change often, so a cost computed by the app would easily be wrong. Compare the token counts with your provider's pricing or bill. Local models are free.

### Why is the AI slow, or why is the output malformed? {#ai.slow}
Keywords: slow, stuck, format error, failed, quality
- Local speed depends on your computer; bigger models are slower; the first call loads the model
- Think mode is much slower
- Small models produce malformed output more often; try a bigger model, a smaller context, or restore the default AI parameters
- You can click "Stop" while it runs
- With an online service, turn on "Concurrency" so Evolve, Clue reasoning and one-click fill send several requests at once; see the next question

### What are "Concurrency", "RPM" and "TPM"? What should I set? {#ai.parallel}
Keywords: concurrency, parallel, at once, faster, slow, online service, API, requests per minute, RPM, TPM, token limit, rate limit, 429
Actions: set:ai
"Settings → AI model" has "Concurrency" below the connection settings, set separately for each service. When on, **Evolve data, Clue reasoning, one-click fill** (in Overview and AI auto-process), **document analysis** (sections extracted at the same time) and **chat organizing** (several chats at once) send several requests at the same time instead of one after another. Measured with DeepSeek: filling 10 notes went from 76 s to 19 s, expanding 10 nodes in Evolve from 76 s to 16 s, judging 20 pairs in Clue reasoning from 246 s to 54 s, analyzing a 60,000-character document from 92 s to 65 s, and organizing 6 chats from 86 s to 36 s.

- **Only these five features send requests at once**; everything else (Q&A, Chat, the AI assistant, link suggestions…) sends one at a time
- **Online services**: on by default, 5 at once; no upper limit, with a warning above 20 (many services return errors (429) or block you for a while when too many requests arrive at once)
- **Local Ollama and LM Studio**: off by default, 2 when turned on; a warning above 4. This only sets how many requests the app sends at once; **how many the service handles at once is set on the service's side**, so use the same number in both places. Otherwise requests just queue. Each extra request needs memory for another context
  - **Ollama**: set by the `OLLAMA_NUM_PARALLEL` environment variable (e.g. 2); quit Ollama completely and start it again afterwards. The app can't read this value, so enter the same number here yourself. Each parallel request takes its own context, so memory is roughly parallel × context. **Ollama forces one at a time for some model architectures** (e.g. the Qwen3.5 family; its log says "model architecture does not currently support parallel requests"), and the settings page warns when it detects such a model
  - **LM Studio**: set by the parallel setting when the model is loaded (on the command line, `lms load <model> --parallel 4`). The settings page reads the context and parallel setting LM Studio loaded, and this number can't go above that parallel setting (a higher number is lowered to it); for more, reload the model in LM Studio with a higher parallel setting. The context is shared by those requests: with context 16384 and parallel 4, four requests share 16384. Measured on an RTX 5070 Ti with a 27B model: 4 at once gave about 2.3× the total speed of one
- Document analysis can only merge concepts and find links after every section is done, so it speeds up less
- Turn it off to send one at a time

Online services also have two per-minute limits your provider sets for your account (see the provider's plan or usage page); they **apply to all online requests**:

- **RPM (requests per minute)**: default 500; 0 = no limit
- **TPM (tokens per minute)**: default 1,000,000; 0 = no limit

Before sending, the app checks how many requests and tokens (estimated from character counts) were used in the last minute and waits a moment if a limit is close, so you don't get blocked. Clicking "Stop" while it waits cancels the request.

- "Stop" cancels every request still running; limits such as "at most N new nodes in total" stay exact
- Nodes expanded at the same time each ask the AI separately, so occasionally you get similar ideas under different titles; identical titles aren't created twice

## AI and notes {#aizone}

### Can the AI write content for me? {#aizone.body}
Keywords: generate content, complete content, AI writing
Yes. In the node panel's AI area, choose "Complete": it says "Generate content" when the node is empty and "Complete content" otherwise. The AI reasons from the title, content and reference notes; afterwards you can "Replace content", "Add to content" or discard it, and replacing is undoable. Reference notes are the activated nodes, or the linked nodes if none are activated.

### Can I ask the AI about one note? {#aizone.ask}
Keywords: ask, question about a note
Choose "Ask" in the node panel's AI area and type your question. You can copy the answer or "Add to content". Document nodes work too: the file's text is read to answer (only what fits in the context if it's long), and the answer can only be copied, not added to the content.

### The content is too thin. How do I fill it out properly? (Deep fill) {#aizone.boost}
Keywords: deep fill, thin content, strengthen content, strength, questions, ask then fill, outline
The regular "Complete content" writes one paragraph from the title and related notes, which often stays thin. "Deep fill" asks first, then fills:

1. In the node panel's AI area, the lower half of the "Complete" tab is "Deep fill". "Strength" next to it is how many questions to ask (1–10, default 3); click the number to change it. Overview and AI automation use the same number
2. Press "✨ Deep fill": the AI reads the note's title, content and related notes, comes up with questions the content doesn't answer yet but a reader would most want to know, then answers each one (several at once when concurrency is on for an online service)
3. You can see every answer; untick the ones you don't want and press "Combine into content"
4. The AI organizes the ticked answers into an outline (sections with 【headings】 and "・" points) appended after the original content. **The first paragraph is always the original content**, placed there by the app; the AI doesn't rewrite it
5. If the preview looks right, press "Replace content" (Ctrl+Z undoes it). Otherwise go "Back to questions" to change your picks, or ask "New questions"

Notes and limits:
- Answers may draw on the AI model's own knowledge, not just your notes, so **how good the result is depends on the model's knowledge and reasoning**: small models or niche topics may give shallow or even wrong answers, so read it before replacing. The model is told to give specific numbers, dates, names and amounts only when it's sure
- Questions the model can't answer are marked "Couldn't answer" and left out
- Each run makes "strength + 2" AI calls (1 for questions, 1 per question, 1 to combine); higher strength is slower and costs more on online services
- There's no length limit; high strength can make the content long
- The questions and answers aren't saved; only the final content you replace with is kept
- Asking questions and combining use the "Complete content" AI parameters; answering uses the "Ask" parameters
- Code, document and chat nodes have no "Complete" tab, so no deep fill either
- Only one node can be deep-filled at a time; if you switch to another node and come back, the progress is still there

### What does "Short" mean? How do I fill them all at once? {#aizone.fill}
Keywords: short content, fill, batch, short description, auto-generated
Actions: action:fillShort action:overview
Nodes the AI grows automatically (building the graph while answering or chatting, concepts from document analysis and chat organizing) usually have only a short description. Such nodes with under 80 characters are marked "Short" in the Overview.

1. Open the Overview; filter first to narrow it down if you like
2. Click "✨ Fill short content (N)" at the top and choose how to fill:
   - **Regular fill**: the AI writes full content from the short description and linked nodes
   - **Deep fill**: for each node, the AI asks "strength" questions the content doesn't answer, answers each, then appends an organized outline after the description (see the "Deep fill" question). You can change the strength (1–10) in the dialog; it's shared with the node panel. About "strength + 2" AI calls per node, so it's much slower than a regular fill
3. Each node is filled and replaced directly; progress is shown and you can stop at any time, keeping what's done. With deep fill, nodes where no question could be answered aren't replaced and count as failed

The whole batch is one undo step: Ctrl+Z restores everything at once. Code nodes and document nodes are never filled.

The "✨ Fill short content (N)" button lives only in the Overview and isn't offered for custom buttons; to start filling with one click, put "✨ Fill short content" (AI automation, also under "More") on a custom button.

### How does AI layout work? {#aizone.cluster}
Keywords: AI layout, layout, arrange, tidy up, group, cluster, categorize, color, by type, classify, center out, spiral, columns, layers, grid, tree, hierarchy, AI color groups, vector, embedding, embedding model, many nodes, second-level grouping, subgroups, split
Actions: action:cluster action:overview
Click "🎨 AI layout" in the Overview, or choose "AI layout" under "More". You start on the settings page:

- **Grouping**
  - **AI groups by content**: the AI groups nodes by title and content (up to 12 groups), names and colors them
  - **No groups, just arrange**: no AI and no color changes; it just tidies up the nodes (works without AI set up)
- **Group by** (when the AI groups by content)
  - **AI reading**: the AI reads each node's title and content
  - **Vector similarity**: the embedding model set in Personal knowledge base (e.g. bge-m3) measures how alike nodes are, grouping runs locally and the AI only names the groups. Fast even for thousands of nodes, good for many imported chats; choose an embedding model in Settings → Personal knowledge base first
- **Number of groups**: auto (the AI decides; with vector similarity it tries 2–12 and picks the clearest split) or exactly 2–12
- **With many nodes** (for example a few thousand imported chats) it takes two steps: an even sample of representative nodes (as many as fit in the AI's context) is used to set the groups and names, then the rest are put into those groups in batches sized to the context length (how many run at once follows the concurrency setting). The progress bar shows how many are done and the time left; "Stop" keeps what's done and puts the rest in "Other". A local model may take over ten minutes for a few thousand nodes
- **Color**: "Nodes take the group color" and "Color block backgrounds" can be turned on and off separately; with both off, nodes are only arranged by group
- **Layout**
  - **Grid**: 3 groups per row, tidy and easy to scan (1 2 3 / 4 5 6); inside a group, every 3 nodes are followed by a blank lane, so you see small blocks
  - **Center out**: the largest, most linked group in the middle; the groups most linked to it go above, below, left and right, the rest in the corners
  - **Spiral**: groups spiral out from the center by size; most compact
  - **Columns**: one column per group, like a board
  - **Don't move**: change colors only; positions stay
- **Inside each group**: "Important ones in the middle" (the most linked node at the group's center, the rest in circles around it with a blank circle between each), "Tidy grid" or "Tree" (the group grows downward along its links)

Without groups, the layouts mean slightly different things: Center out puts the most linked node in the middle with rings around it; Spiral spirals nodes out from the center by link count, with a gap between turns so the spiral line shows; there's also **Tree**: starting from the most linked node, the nodes grow downward along their links, children on the next row and each parent centered above its children; a separate cluster becomes another tree, and unlinked nodes go below the trees; Columns becomes **Layers**: starting from the most linked node, nodes one step away go in the next column, two steps in the one after, and unlinked nodes in the last column.

With AI grouping, "Start grouping" shows a preview first: rename groups, click a swatch to change its color, or click ✕ to drop a group (its nodes move to "Other" and keep their colors). You can still change the color and layout options, then click "Apply"; "← Settings" goes back.

In the preview, "**Split into subgroups**" splits each group into 2–6 subgroups (groups with fewer than 8 nodes stay whole) using the same method as the first level: with vector grouping it reuses the same vectors and only asks the AI to name the subgroups, so it's fast; with AI reading the AI reads each group again and splits it (nodes it doesn't place go to that group's "Other"). Subgroups can be renamed too; they keep the group's color, and when applied each subgroup becomes its own small block inside the group's area (with a few empty cells between them). "Undo subgroups" goes back to one level, and "Group again" starts over; Stop during splitting keeps the groups already split.

Arranging moves the nodes and pins them to cells; afterwards the view moves and zooms so the whole layout is visible (if it's too big, you see it from the top left). The whole change is one undo step (Ctrl+Z). With block backgrounds on, block colors already inside the layout area are replaced (use "More → Remove page background" to clear them all at once). Group names are only for the preview and aren't saved. Your settings are remembered for next time.

## Q&A {#qa}

### What is Q&A? {#qa.what}
Keywords: Q&A, ask, question, citations, reasoning path
Actions: action:qa
Click "Q&A" in the toolbar to ask about the notes in this tab. The AI answers **only from this tab's notes**, cites the nodes and sources it used, and lights up the reasoning path on the map; click a step to fly to that node.

### How do I set the Q&A scope? {#qa.scope}
Keywords: scope, activate, extend, 0 hops, 1 hop, 2 hops, Q&A knowledge base
Actions: action:qa
At the top of the Q&A panel choose the whole tab or only activated nodes; with activated nodes you can "Extend" 0–2 hops: 0 uses only the activated nodes themselves, 1 or 2 add linked nodes that many hops away. When there are too many linked nodes, the less relevant ones are skipped.

When the personal knowledge base is set up, "📚 Also search the knowledge base (up to 5 passages)" appears below the scope: the checkbox turns it on or off for Q&A (the same switch as Q&A under "Settings → Personal knowledge base → Where it's used"), and clicking the count lets you change it (1–100). It works the same as in Chat.

### What is the citation check? {#qa.check}
Keywords: citation check, numbers, verify, confidence, hallucination
The app checks whether the numbers in the answer appear in the cited notes, and warns you to compare with the original when they don't or when nothing is cited. The answer also shows the model's self-rated confidence, for reference only. Answers that cite no notes are flagged; treat them with care.

### What is "Build graph while answering"? {#qa.live}
Keywords: build graph, drafts, auto build, graph level, off, no drafts, lean, standard, rich
When checked, the AI turns the answer into drafts on the map as it answers (nodes labelled "AI draft"). The button next to it sets the graph-building level, shared with Chat:

- Off: no drafts (same as unchecking it; picking another level checks it again)
- Lean: conclusions only
- Standard: conclusions plus the main terms
- Rich: every term, plus a second pass after the answer to pick up more

Drafts are listed below the answer in a folder-style index (same as in Chat): [+] adds one, [✕] discards it, or add them all at once; adding can be undone.

- If you haven't decided yet, just close the Q&A panel; the drafts stay on the graph. Click a draft on the graph (or reopen Q&A) to bring back the draft list and decide. They're only dropped when you switch tabs
- Clicking a draft on the graph selects it (solid outline, its row is marked in the list); click it again or click empty space to deselect. Press Delete while it's selected to remove that draft (and draft links to it)

### Why isn't Q&A history saved? {#qa.nosave}
Keywords: history, save, record
Q&A is a one-off query and is deliberately not saved; add valuable conclusions to the vault with "Build graph while answering". For multi-turn discussions you want to keep, use Chat; chat history is saved in the tab.

## Chat {#chat}

### How is Chat different from Q&A? {#chat.what}
Keywords: chat, conversation, multi-turn, discuss, difference, dimmed, highlighted, stuck
Actions: action:chat action:qa
- **Q&A**: one question at a time, answered only from your notes with a reasoning path; not saved
- **Chat**: multi-turn discussion that cites your notes and can grow new concepts into drafts on the map; chat history is saved in the tab so you can continue later

By default chat **only produces drafts** (new nodes, links, additions to existing notes), which are added only when you check them; with "Write directly" checked it writes them into the vault while answering instead (see "How do "Build graph while chatting" and the building level work?"). Either way chat only adds or extends: it never deletes, renames or colors nodes, and never touches tabs. To have the AI change other parts of the map, use the "AI assistant".

Notes cited in an answer stay highlighted on the map while the other nodes dim. Closing the chat window restores them; if they are still highlighted after the window is closed, press **Esc** on the map (the same works for Q&A paths and clue chains).

### What do chat modes do? {#chat.mode}
Keywords: mode, question, casual, discuss, code, problem solving
The mode changes how the AI answers: Question (direct answers), Casual, Discuss, Code, **Problem solving** (break a problem down, find causes and solutions together, and grow the discussion into a problem map; see "How do I work through a problem with questions, causes and solutions?"). Switch it next to the input box.

### How do "Build graph while chatting" and the building level work? {#chat.build}
Keywords: build graph, level, off, no drafts, lean, standard, rich, drafts, auto-add, write directly, skip drafts
With "✨ Build graph while chatting" on, the AI turns the discussion into drafts: new nodes, links, and additions to existing notes. Levels (shared with "Build graph while answering" in Q&A):

- Off: no drafts (same as unchecking it; picking another level checks it again)
- Lean: conclusions only
- Standard: conclusions plus main terms
- Rich: every term, with a second extraction pass after the answer

Drafts are listed on the right in a **folder-style index**: drafts and the existing nodes they connect to (the whole connected range) form a tree, so you can see what hangs under what (question → cause → solution); rows with children have a ▾ you can click to collapse them (a collapsed row shows how many items it hides) and click again to expand. Branches unrelated to this chat (no drafts and no nodes written in it) start collapsed, so only the branches the new items attach to are open; if a collapsed branch hides drafts, its "+n" turns bold white as a reminder. Each draft has [+] to add it and [✕] to discard it; "Add all" and "Discard all" handle everything at once. If you discarded something by mistake, click "🌱 N nodes, N links" under that answer to bring back the drafts it grew (anything already added or still in the drafts isn't duplicated; this works while the chat stays open, and isn't needed for Write directly). Adding a parent first and its children later is fine; the relations still get linked. Click a row to find it on the map. With "Write directly" on, the same index lists the nodes written in this chat (marked "new").

**Write directly**: with "Write directly" checked, drafts are skipped: while the AI answers, nodes, links, content additions (and, in Problem solving mode, status changes) are written into the vault and grow on the map right away, with nothing to click. The switch is remembered. Each reply is one undo step, so one Ctrl+Z takes back the whole reply. Drafts or not, chat only adds or extends; it never deletes or renames existing nodes.

### Can I regenerate an answer? {#chat.regen}
Keywords: regenerate, answer again, more concise, more detailed
Yes. Under an answer choose "Regenerate": answer again, more concise or more detailed.

### How are bold text and lists shown in AI answers? Why can't I click links? {#chat.format}
Keywords: format, bold, list, table, Markdown, link, image, security
Answers in Chat, Ask and the AI assistant show Markdown as formatting: bold, bullet and numbered lists, headings, tables, quotes and code.

AI answers, imported documents and moved-in chats may contain unknown content, so for safety:

- HTML in an answer is shown as plain text and never runs
- Links show only their text; the address is in the tooltip and can't be clicked. Copy it into your browser if you need it
- Images are not loaded; only "🖼 description" is shown, so nothing is fetched from outside

### Can I attach files for the AI? {#chat.attach}
Keywords: attach, file, upload, image, PDF, drag
Yes. Click "Attach file" or drag files onto the chat page; txt, md, docx, pptx, PDF, images and more are supported. When attaching, choose:

- **Create document node**: the file becomes a document node on the map that Q&A and chat can use later
- **Only this chat**: the file belongs to this chat only, and the history stores just a link to it

Images and scanned PDFs need a model that can see images; every page of a scanned PDF is sent as an image (no fixed count; follows Settings → AI features → Document analysis → PDF to images), and with many images the scope line warns it may be slow or exceed the context. Long attachments are cut to their first part.

### What does "Will use N notes" above the input mean? {#chat.scope}
Keywords: reference scope, notes, characters, length limit, context, exceeds context, many chats, activate chats, which notes, passages, activation mode, hops, leave out notes, exclude notes, use none
It shows how many notes, and roughly how many characters (including attachments), the AI will reference when you send.

With activated nodes, an extra row appears above it: "⚡ Use activation mode (N nodes)　Hops: 1　✕":
- When ticked it focuses on the activated nodes; untick it to pick from the whole tab by topic, as if nothing were activated
- Click the hop count to change it (0–2): 0 uses only the activated nodes themselves, 1 or 2 add nodes linked 1 or 2 hops away (same as "Extend" in Q&A). The scope then says "(activated nodes only)" or "(activated nodes + 1 hop)"
- ✕ clears the activation (all activated nodes are deactivated); the next time you activate nodes it's back to the default: ticked, 1 hop

When the tab has more than 40 chat nodes (💬) and nothing is activated, the AI can only pick some of them based on your question, so it adds "this tab has many chats, so consider activating the ones you want": press Activate (A) and click the chats you're asking about, and the scope focuses on them.

Click the note count (the bold N) to open a small window listing each note that will be used, with its name and character count (chats have 💬). Notes that aren't activated **share** one character budget: about 12,000 characters with an online service, or a quarter of the context length in Settings → AI model with a local model. Short notes are sent in full and long ones split what's left, so with only a few notes each one is usually sent in full; every note gets at least 250 characters (1,200 for chats, documents and code). Ones that are still cut show like "1,207 / 8,532 chars" (sent / original); activate them to send them in full (activated notes share half the context, with no limit on online services).

The list is a folder-style index like the drafts (notes are nested by their relations), with each note's type icon, ID and status. To keep a note from the AI, click its row (or its [✕]): that note **and everything under it** turn grey and struck through, and the button becomes [+]. If you still want some of the notes underneath, click their rows (or [+]) to use just those again. Clicking a row doesn't jump to the node on the map. "Use all" and "Use none" below switch everything at once. Left-out notes stay out for the rest of this chat (every later turn too) and come back when you start a new chat or switch to another chat. Drag the window's right edge to widen it, its top edge to make it taller, or the top-right corner for both (the bottom-left corner stays put); double-click a handle to restore the default size.

The notes are picked by **topic**: what you're about to ask plus the previous question in this chat. So when you switch to another chat, the count changes to match that chat's topic (for example a chat about writing a prime-number program only picks the few notes about primes); in a new chat before you type anything, you get the tab's main notes.

Activated nodes have no fixed limit: for local models (Ollama, LM Studio) they share about half of the context length in "Settings → AI model" (estimating 1 character ≈ 1 token; e.g. about 16,000 characters for 32K), split evenly, with short ones leaving the rest to others and at least 800 each; online services (OpenAI-compatible) have no context length, so activated nodes are sent in full. To let a local model see more, raise the context length or activate fewer notes.

When the estimate exceeds 80% of the context length (room is needed for the answer), the scope shows "⚠ may exceed the model's context": the AI may then miss the beginning or fail outright. Online services don't show this warning. The list when long, and clicking a name selects that node on the graph. Drag its top-right corner to resize it, double-click to restore the default; Esc or clicking outside closes it.

When the personal knowledge base is set up, "📚 Also search the knowledge base (up to 5 passages)" follows: the checkbox turns it on or off for chat, and clicking the count lets you change it (1–100).

### Where is chat history kept? How do I manage it? {#chat.history}
Keywords: chat history, rename, delete chat, save, manage, search chats, delete several
Actions: set:chats
Chat history is stored in the vault and belongs to its tab: it is encrypted when the tab is locked, included in exported backups, and deleted with the tab.

- The history list on the left of the chat page: open, rename or delete a chat, or click 🧩 to organize it into nodes
- "Settings → Chat history": turn saving off (existing chats stay). "Manage chat history" lists the chats of every tab in the same kind of list as Tab manager (title, tab, messages, last updated); filter by title, tab or source and click a column header to sort. Click a row to select it, double-click or ↗ to open (switches to its tab and opens the chat page), 📖 to read the original chat (read-only), ✎ to rename; checked chats can get chat nodes in bulk ("Create chat nodes", in their own tabs, skipping ones that have one) or be deleted. A locked tab has to be unlocked before its chats are listed

### Do drafts disappear when I close Chat? {#chat.close}
Keywords: close, drafts, keep
No. Drafts stay on the map after you close Chat; reopen it to continue. Starting a "New chat" keeps the current one in the history.

## Document analysis {#doc}

### How do I turn a document into a map? {#doc.how}
Keywords: document analysis, PDF, Word, import document, map, organize
Actions: action:doc
Choose "Document analysis" under "More" (or "From a document…" when adding a tab), then pick a file or drag it onto the window. The AI reads the document, extracts concepts and finds relationships, then shows a preview: check concepts, edit titles, and click "Create tab". Every concept carries its source page.

### Which formats are supported? What are the limits? {#doc.formats}
Keywords: format, supported, limits, size, docx, pptx, PDF, image, scanned
- Supported: text files (txt, md, csv, json, log, html), Word (.docx), PowerPoint (.pptx), Excel (.xlsx), PDF, images
- Excel: each sheet becomes a text table (one row per line, cells separated by " | "); formulas use their calculated values, date formats become dates, and hidden sheets are skipped. Citations point to the sheet number ("Sheet 2"). Charts, pictures and cell colors aren't read
- Up to 30 MB and about 150,000 characters per file, split into at most 30 parts (with a small context length each part is shorter, so 30 parts may hold less than 150,000 characters). Longer documents are only analyzed from the start; the result says what percentage was analyzed, up to which page, how many characters are left, and whether characters or parts were the limit. To analyze the rest, use a page range starting from that page; when parts were the limit, a longer context length also helps
- Images and scanned PDFs need a vision model. Scanned PDFs have no page limit, but each page is shown to the model once; with many pages or a large file (big pages on average) you're warned it may be slow, and you can stop at any time
- Pages of a text PDF that are mostly pictures (photos, charts, diagrams, ads): when the file averages over 100 KB per page, pages with fewer than 200 characters count as picture pages. Their text is still read, and if the model can read images they're also sent as images (labelled like "p.3 (picture)"); otherwise only the text is read and this is noted. Examples: a one-page fingering chart, full-page photos in a magazine. Ad pages are still extracted, but their concept titles end with “(ad)” (e.g. “Premium whisky (ad)”) so you can tell them apart; covers, contents and copyright pages are skipped (the prompt can be edited in Settings → AI prompts → Document analysis)
- How the app knows whether a model can read images: Ollama and LM Studio are asked directly (the model's "vision" capability); online services can't be asked, so it's judged by the model name (e.g. gpt-4o, gpt-5, names containing vl or vision)
- Only need some pages: fill in "Page range" before starting, e.g. `10-30`, `1-5, 8`, `20-` (to the last page); pages for PDFs, slides for PowerPoint, sheet numbers for Excel, not used for other formats
- To always read only the first pages: Settings → AI features → Document analysis → PDF to images, up to 8 / 20 / 50 / 100 pages (default all pages); Document analysis, Auto-organize files and chat attachments all follow it
- Save old .doc / .ppt / .xls files as .docx, .pptx, .xlsx or PDF first
- Remove passwords from PDF or Office files first

### Can I change how many nodes are created? {#doc.max}
Keywords: concepts, node count, limit, how many
Actions: set:ai
In "Settings → AI features → Document analysis", choose the maximum number of concepts: 12, 18, 24 (recommended), 30, 42, 48, 60, 80 or 100. For ordinary documents 24–30 reads best; for a whole book or a report of hundreds of pages, choose 42 or more and use a model with a large context (an online model, or raise Ollama's context). With many concepts the graph gets crowded.

The document is split into parts by the model's context, and the AI is asked for a number of concepts per part based on its length (at most about one per 600 characters, at least one per 1,500), then they are merged down to this maximum; a short document naturally yields fewer concepts than the maximum.

### What does the resulting tab look like? {#doc.result}
Keywords: result, overview node, concepts, sources, pages
A pinned document overview node (title and summary) sits in the center; concept nodes form a circle linked to it, and concepts are linked to each other where the AI found relationships. Each concept's source records the page (or slide); quoted excerpts are highlighted in the PDF viewer.

### Document analysis failed. What should I do? {#doc.fail}
Keywords: failed, error, no result, stop
- Check the AI setup ("Settings → AI model" → "Test connection")
- Try a bigger model, or a smaller context
- A failed part is skipped and the rest continues; if merging or finding relationships fails, a simpler method is used
- You can click "Stop analysis" at any time

### How do I turn many files into nodes at once? Can I schedule it? {#doc.auto}
Keywords: auto-organize files, batch, folder, many files, schedule, timer, every day, overnight, summary, key points, Q&A cards, timeline, breakdown, depth
Actions: action:autoFiles
"More → 🗃 Auto-organize files":

1. **Files** (the ? next to the title lists supported formats and limits): pick some files or a whole folder (including subfolders, up to 1,000; exclude rules use the same syntax as the knowledge base sync folder). With "Only new or changed files", files already organized and unchanged are skipped (judged by modified time and size)
2. **How the AI breaks it down**:
   - **Concepts**: same as Document analysis (concepts, relations, page citations)
   - **Summary + key points**: the overview holds a summary and each key point is a node
   - **Q&A cards**: rewritten as question / answer nodes, good for review
   - **Timeline**: events in order, chained left to right
3. **Depth**: Light / Standard / Detailed; max nodes per file = the Document analysis node limit in Settings → AI model × 0.5 / 1 / 1.5
4. **Where to put it**: all in one new tab (one cluster per file, side by side, created when the batch is done), one new tab per file (each created as soon as it's done), or **add to current tab** (one cluster per file in free space, one undo step each; not available when the tab is locked or for schedules; if you switch tabs midway, the rest goes into a new tab)
5. **When**: start now, at a set time (once), or every day at a time. **The app must be open**; scheduled jobs are listed at the top of the window and can be cancelled. Daily jobs scan the folder again, so newly added files are included

You don't have to watch: closing the window keeps it running in the background, and reopening shows the progress; Stop works at any time and finished files are still created. At the end each file is listed as done, failed or skipped (with the reason), and failed ones can be retried. Except for "Add to current tab", everything goes into **new tabs** and existing tabs aren't touched, so if you don't like the result just delete the new tab (additions to the current tab can be undone with Ctrl+Z).

Supported formats: txt, md, csv, json, log, html, docx, pptx, xlsx, pdf, png, jpg, webp (images and scanned PDFs need a model that can read images; otherwise that file is listed as failed); up to 30 MB per file and about 150,000 characters read per file.

Note: a local model keeps the GPU busy for a while; online services bill by usage, so watch the cost with many files. Scanned PDFs and images need a model that can read images. The per-part instructions for Summary, Q&A cards and Timeline can be edited in Settings → AI prompts → Document analysis.

## Bring Your Chats {#move}

### How do I bring in chats from ChatGPT, Claude or Gemini? {#move.how}
Keywords: Bring Your Chats, import chats, ChatGPT, Claude, Gemini
Actions: action:chatImport
Choose "Bring Your Chats" under "More" (or when adding a tab), then pick the export file or drag it onto the window. The list shows every chat; search, check and preview them, then click "Move into new tab". Imported chats become the new tab's chat history, so you can open them in Chat and continue.

### How do I export chats from each AI? {#move.export}
Keywords: export, ChatGPT export, Claude export, Grok export, Takeout, download
- **ChatGPT**: Settings → Data controls → Export data; download the zip from the email
- **Claude**: Settings → Privacy → Export data; also an emailed zip
- **Gemini**: Google Takeout → select only "My Activity" → "Multiple formats": set My Activity to JSON → "All activity data included": choose only Gemini Apps → export. Not the "Gemini" item in the Takeout list: it only has Gems and other settings, no chats. If you pick the wrong one or the format is HTML, reading the file explains how to export again
- **Grok**: export your account data in Settings, download the emailed zip and pick it directly (the chats are in prod-grok-backend.json inside). For regenerated replies, only the branch you ended up with is moved
- Other services (DeepSeek…): use "Paste text"

You can pick the zip directly or the extracted conversations.json.
- Newer ChatGPT zips split chats into several files (conversations-000.json, conversations-001.json…); they're read together
- Claude's export may come as several zips (conversations-000.zip, projects-000.zip…); pick the one starting with conversations
- Dragging a zip or conversations.json onto the window hands it to Bring Your Chats even if it isn't open (it isn't treated as document analysis)

### No export file. Can I copy and paste? {#move.paste}
Keywords: paste, copy, share page, share link, DeepSeek, Grok
Yes. Open the chat or share page in your browser, select all (Ctrl+A), copy, and paste into "Paste text". ChatGPT, Gemini, DeepSeek and Claude pages are split into questions and answers by their page structure (reasoning is left out); otherwise markers like "You said:" or "User: / Assistant:" are used, and if none are found everything becomes one answer.

### Why can't the app fetch a share link itself? {#move.link}
Keywords: share link, URL, fetch, scrape
The services' terms forbid automated fetching of share pages, and verification checks often block it anyway. So open the share page in your browser yourself, copy it and paste.

### Can I import a very large export (hundreds of MB)? {#move.big}
Keywords: large file, huge, thousands of chats, stuck, 4GB
Yes, up to 4 GB. The file is read in pieces rather than loaded into memory at once, and progress is shown for reading and moving. The list shows at most 300 chats at a time; search to narrow it down. "Select all" selects every matching chat.

### What happens if I import the same export twice? {#move.dup}
Keywords: duplicate, already moved, import again, incremental, add to existing tab, current tab, same tab, only new
The app uses the source and chat id to find chats already moved; they are marked "Already moved: (tab)" and unchecked by default, and you can check "Show only chats not moved yet". Locked tabs aren't checked.

**Incremental moves**: in the "Move into a new tab" menu to the left of the buttons at the bottom you can choose **Move into the current tab** or any tab under **Add to an existing tab** instead. New chats are added to that tab's chat history (chat nodes, if you create them, go into free spots next to the existing nodes) and its existing nodes and chats stay as they are — handy for exporting regularly and only adding the chats you had since. Locked tabs can't be chosen until you unlock them.

### Can imported chats be organized into nodes? {#move.organize}
Keywords: organize, 🧩, concepts, AI organize
Yes, from two places:

- Check "Also organize into nodes with AI" when moving
- Later, click 🧩 next to the chat in the history list on the left of the chat page

Each chat becomes a group: one overview node plus concept nodes (pinned in a circle), with concepts linked in the order they first appear in the chat. If "Create a chat node for each chat" was also checked, the chat node sits right below the overview, which links to it (chats that failed or were stopped get one below afterwards); if the chat already has a chat node, the overview links to it. Each chat is one undo step; organizing an already organized chat creates a new copy and keeps the old one.

### How long does organizing many chats take? {#move.time}
Keywords: how long, time, estimate, many chats, stop
Each chat takes several AI calls, so it depends on the model's speed. With more than 20 chats checked you'll see an estimate and confirm first; while organizing, the remaining time is shown and you can stop at any time, keeping what's done.

### What are the "chat path" and "Message N" sources? {#move.path}
Keywords: chat path, 🧭, message number, source, next
- Select an overview node and click "🧭 Show chat path" in the panel to light up the concepts in the order they appear in the chat
- A concept's source reads "Message N"; clicking it opens the original chat (the read-only window) and scrolls to that message
- The overview node's doc opens the whole chat; to continue it, click "Open in Chat" in the window

## Import, export and backup {#backup}

### How do I back up? {#backup.export}
Keywords: backup, export, JSON, save
Actions: action:export
Choose "Export backup" under "More"; all tabs (including chat history) are saved to one JSON file. Locked tabs are exported encrypted, never in plain text.

### How do I restore from a backup? {#backup.import}
Keywords: restore, import, backup, replace, incremental import, don't overwrite, merge backup, only add new
Actions: action:import
Choose "Import backup" under "More":

- **A full backup**: pick one in the confirmation
  - **Replace and import** **replaces everything currently in the vault**; the current content is first backed up automatically to `vault\backups`
  - **Incremental import** leaves your current content alone and only adds **tabs the vault doesn't have yet**. Tabs you already have (the same tab, locked ones included) are skipped as a whole — nothing is overwritten and changes inside them aren't merged; the knowledge base isn't imported. Importing the same backup again skips the tabs it added last time. Legacy (v3) backups have no stable tab ids, so every tab counts as new
- **A JSON with a single map**, or a file from the file manager's "Export selected tabs only", is added as new tabs without touching other tabs

A report shows what was imported and what was skipped.

### Can I import backups from the old single-file HTML version? {#backup.legacy}
Keywords: old version, HTML version, legacy, convert, v3
Yes, pick the old JSON with "Import backup". Note:

- The old password isn't in the backup, so previously protected tabs are imported unencrypted; set a password and lock them again
- The old "Help" tab is skipped
- Sources from the old AI document analysis become page links; you need to set the source file's location again
- Old settings and AI settings aren't in the backup

### What isn't included in a backup? {#backup.excluded}
Keywords: excluded, settings, keys, undo history
A backup contains only the vault's content (tabs, nodes, links, sources, chat history). It **doesn't** include settings, API keys, undo history or token usage statistics. Settings can be exported separately; see the next question.

### Can I take my settings to another computer? {#backup.settings}
Keywords: settings file, export settings, import settings, move, new computer, back up settings
Actions: set:env
Yes. In "Settings → Environment → Settings file", click "Export…" to save a JSON file; on the other computer click "Import…" and choose it, then confirm to replace the current settings (appearance, theme, language, AI service and model, concurrency, prompts, custom buttons, node ranks…).

For safety, these are **not** included, and importing keeps this computer's current settings for them:

- API keys (in Windows Credential Manager; enter them again on the new computer)
- Passwords and auto-lock (the password is in the vault; security settings can only be set by hand on that computer)
- Tabs authorized for AI (only you can authorize a tab)
- The knowledge base sync folder (paths differ between computers)

### How do I import a backup that has encrypted tabs? {#backup.encrypted}
Keywords: encrypted tab, import, restore, backup password, password, replace, incremental import, re-encrypt
Actions: action:import
Encrypted tabs in a backup are ciphertext, so you need **the password the backup was made with**:

- **Replace and import** restores the vault as it was in the backup, **including its password** (you'll unlock with that password afterwards). You're asked for the backup's password first; if it's wrong or you cancel, **nothing is imported** and your current data stays as it is. If your current vault has encrypted tabs, the confirmation also warns that they'll be replaced (the automatic backup made before replacing keeps them encrypted, so you can import them back later)
- **Incremental import**, or a file with selected tabs: enter the backup's password, and if your current vault has its own password, **enter the current password too**. The imported encrypted tabs are re-encrypted with the current password and stay locked (the backup's password no longer opens them). If your current vault has no password, the backup's password is kept. If you can't remember the backup's password, cancel and choose "Import the other tabs only" to skip the encrypted tabs

After 5 wrong passwords in a row you have to wait 30 seconds, the same as unlocking. The AI assistant can't enter passwords or import encrypted tabs for you.

### Why were some tabs skipped when importing? {#backup.skipped}
Keywords: skipped, import failed, encrypted tab, report
In an incremental import without the backup's password, **encrypted tabs** are skipped (see "How do I import a backup that has encrypted tabs?"); the import report lists skipped tabs. Other skipped data (e.g. links pointing to missing nodes) is also listed in the report.

## Password and encryption {#lock}

### How do I set a password? {#lock.setup}
Keywords: password, set password, encryption, protect
Actions: action:lockMgr set:lock
In "Settings → Password & lock", choose an encryption level, then set the password:

- **Basic encryption**: a 4–8 digit PIN entered on the on-screen keypad
- **Strong encryption**: letters, digits and symbols, 8–128 characters

After that you can lock tabs.

### What's the difference between basic and strong encryption? {#lock.levels}
Keywords: basic, strong, level, security, brute force, AES, AES-256, Argon2, encryption method, password length
Both really encrypt with the same mechanism: content is encrypted with **AES-256-GCM**, and the key is derived from the password with **Argon2id** (deliberately slow: every password guess costs time and memory, making brute force expensive). They differ in password strength:

- Basic: stops people looking over your shoulder or opening the database with other programs; but if the files are copied, a PIN has so few combinations it could be cracked within days
- Strong: also resists brute-forcing after the files are copied

Basic suits light office use; choose strong for sensitive data.

### How do I lock a tab? {#lock.tab}
Keywords: lock, lock tab, encrypt tab
In tab management ("⋯" on the tab bar) click that tab's 🔒, or turn on its switch under "Protected tabs" in "Settings → Password & lock". You can also choose "Encrypted blank map" when adding a tab. Once locked, the tab's content (nodes, sources, chat history) is stored encrypted.

### How do I unlock? Does it lock again automatically? {#lock.unlock}
Keywords: unlock, lock again, auto-lock
Switch to the locked tab and click "Unlock with password", or right-click the canvas (or the tab itself) and choose "🔓 Unlock". Afterwards, click 🔓 "Lock again" in tab management, or use "Lock now" to lock all protected tabs at once.

All encrypted tabs share one password: while any of them is unlocked, other encrypted tabs open without asking again (the same approach as password managers and locked notes); once all are locked again, the password is needed. High-risk actions such as permanently removing protection or deleting an encrypted tab always ask for the password again. Idle auto-lock and "Lock now" protect you when you step away.

### How do I set idle auto-lock? {#lock.auto}
Keywords: idle, auto-lock, away, timeout
Actions: set:lock
In "Settings → Password & lock", enter the number of minutes for "Idle auto-lock" (default 15, up to 240; **0 = don't auto-lock**). After that much idle time, all unlocked tabs lock again and the key is cleared from memory, so the password is needed again.

### How do I lock every tab at once? {#lock.all}
Keywords: lock now, lock all, leaving desk
Actions: action:lockAll
Use "Lock now" (it can be a custom button), or "Lock all now" in "Settings → Password & lock".

### I forgot my password. What can I do? {#lock.forgot}
Keywords: forgot password, recover, reset
**There is no way to recover it**; locked content can't be restored. That's the price of real encryption: not even the app can decrypt it. Keep your password somewhere safe.

### What happens after too many wrong passwords? {#lock.wrong}
Keywords: wrong password, attempts, wait
After 5 wrong attempts in a row you must wait 30 seconds. This only stops guessing in the app's own screen, not cracking copied files, so the password itself must be strong.

### How do I change or remove the password? {#lock.change}
Keywords: change password, new password, remove password, change level
Actions: set:lock
In "Settings → Password & lock":

- "Change password / level": enter the current password, then change only the password or switch levels; data isn't re-encrypted
- "Remove password": remove protection from all tabs first

### How do I stop encrypting a tab? {#lock.unprotect}
Keywords: remove protection, decrypt, unencrypt
Actions: set:lock
Turn off its switch under "Protected tabs" in "Settings → Password & lock"; the tab's content is stored back in the vault unencrypted. This is a high-risk action, so it **always asks for the password**, even if the tab is already unlocked.

### Are external files encrypted too? {#lock.external}
Keywords: external files, attachments, paths, encryption scope
No. For external files or URLs in docs and sources, only the **path** is encrypted; the files themselves stay in plain text and anyone can still open them. When you lock a tab with external files, the app warns you first.

### What are the limits of encryption? {#lock.limits}
Keywords: limits, hibernation, memory, security, page file
While a tab is unlocked, its content is in memory as plain text; when the computer hibernates or runs low on memory, Windows may write it to the hibernation file or page file. A desktop app can't fully prevent this. Turn on idle auto-lock and lock tabs when you leave your desk.

Edits to an unlocked tab aren't encrypted and saved on every change (encrypting a whole tab takes hundreds of milliseconds when it has many nodes, which would make every action lag). They're saved about 3 seconds after you stop editing (at least every 30 seconds while you keep editing), and always before locking, exporting, importing, or closing the app. So if the app crashes, the last few seconds of edits may be lost. Positions of nodes drifting on their own aren't saved on a timer either—only when you drag a node, switch tabs, or lock. Tabs with many nodes also take longer to unlock and lock.

## AI auto-process {#auto}

### What is "AI features"? Where are the AI features set up? {#ai.features}
Keywords: AI features, AI feature settings, auto-suggest links, document analysis settings, Evolve settings, Clue reasoning settings, fill settings, default parameters, tabs
Actions: set:aifeat
"Settings → AI features" gathers the settings of each AI feature, one tab per feature:

- **Link suggestions**: the "Auto-suggest links" switch (ask the AI for suggestions after you edit a node)
- **Document analysis**: the maximum number of concepts and how many pages of a PDF become images
- **Evolve, Clue reasoning, Fill short content**: default parameters for each AI auto-processing flow (Evolve's advanced settings are on the same tab). "More → AI auto-processing" starts with these; when you change them there and press Start, they're remembered here too. "Restore defaults" goes back to the app's defaults

Which AI service, address, model, key and concurrency to use is still in "Settings → AI model"; prompts and AI parameters like Temperature are in "Settings → AI prompts".

### What is "AI auto-process"? {#auto.what}
Keywords: auto-process, automation, flow, without confirmation
Actions: action:evolve action:clue action:autoFill
The AI runs a fixed flow and processes the tab's data on its own, without asking at each step. It only works in tabs **authorized for AI to operate** (if the tab isn't authorized yet, the top of the screen guides you; click "Authorize and start"). Choose a feature in the "AI auto-process" section at the top of "More". Each feature has its own screen with three stages:

1. **Setup**: settings (e.g. max nodes), with a suggestion to duplicate the tab as a backup first
2. **Progress**: how far it is and how long it's taken, in a small window at the lower right so you can watch the map grow; click "Stop" any time (finished work is kept)
3. **Report**: which nodes and links were added, which contents were filled, how many calls failed; undo the whole run at once

Current flows:

- **Evolve data**: grows new nodes outward round by round (see the next question)
- **Clue reasoning**: finds hidden relationships in the graph and creates "🔍 finding" nodes
- **Fill short content**: fills all AI-created nodes with short content at once; same as "Fill short content" in Overview, but without step-by-step confirmation. "Fill method" can be regular or deep fill; the deep fill strength is shared with the node panel

### How do I use "Evolve data"? How much does it grow? {#auto.evolve}
Keywords: evolve data, evolve, basic settings, advanced settings, expand, grow nodes, details, rounds, saturated, angle, association, experiment, branch at hesitation, distant relatives, diverge then converge, MTP
Actions: action:evolve
Choose "🌱 Evolve data" at the top of "More". If the tab isn't authorized yet, you're guided to authorize it first: "Authorize and start" explains and asks before starting. Each round, the AI expands the nodes added in the previous round (all nodes in round 1, most-linked first) into new sub-concepts, links them to the original node, and then fills in the new nodes' content. The settings are on two pages: "Basic settings" has the first five below, "Advanced settings" has the association experiments. Settings on both pages apply; when any experiment is ticked, the "Advanced settings" tab shows how many. The authorization status always stays at the top. Settings:

- **Rounds** (1–10): stops early when a round adds nothing, meaning it's saturated
- **Max new per node** and **max new in total**: control size and time
- **Change angle each round**: looks from details, uses, causes, limits, related people and events, in turn (edit the list in "AI prompts → Evolve data"); helps small tabs grow
- **Fill new nodes' content**: don't fill, regular fill, or deep fill (after each round, new nodes with short content are filled)
- **Deep fill strength** (1–10): questions per node when deep fill is chosen; shared with the node panel and Overview. About "strength + 2" AI calls per new node, so it's much slower over many rounds
- **Association experiments** (on the "Advanced settings" page, marked "(Experimental)", all off by default; when off it works exactly as before; you can tick several):
  - **Branch at hesitation**: when the AI writes each new concept's name, look at the other words it almost wrote as the first word (at least 5% likely), then ask the AI for one more concept starting with each, following the paths the model didn't take. Needs an AI service that provides token probabilities (llama.cpp, vLLM, OpenAI and others do; if not, the report says so and it's skipped); one extra AI call per node
  - **Distant relatives**: use the Personal knowledge base embedding model to find notes somewhat but not very similar to this one (ranked between the top 10% and 35% by similarity and not yet linked, up to 2), and ask the AI for an in-between concept that connects them. Needs the embedding model
  - **Diverge then converge**: first ask the AI at high temperature to brainstorm 12 ideas, drop those too close to existing notes (by vectors with an embedding model, otherwise by title), and pass the most different ones to the expansion; one extra AI call per node
  - Each round the report also lists what each method contributed (lines starting with 🧪: nodes grown by branching, bridging links to distant relatives, ideas used). To compare, "Duplicate as new tab" first and run each method on the same data
  - Why not use MTP (multi-token prediction) directly: MTP only guesses the main model's next 2–3 tokens to speed it up, so its guesses are almost always what the main model would write anyway and bring no new direction; its drafts also stay inside the inference engine where the app can't reach them. Branch at hesitation uses the token alternatives the model itself reports instead

Usually the first round grows the most and later rounds add only one or two; tabs that cover a wide range grow longer. Titles that already exist aren't created again, and new nodes are marked as AI-created. The report lists how many nodes were expanded, added and linked in each round.

**Note**: stopping means the AI has run out of associations for the topic, not that the knowledge is complete.

### How do I use "Clue reasoning"? What is a "🔍 finding" node? {#auto.clue}
Keywords: clue reasoning, clues, hidden relationships, finding, reasoning, find connections, deep reasoning, 🔍
Actions: action:clue
Choose "🔍 Clue reasoning" at the top of "More" to find relationships nobody noticed; if the tab isn't authorized yet, you're guided to authorize it first:

1. **Rank importance**: nodes with many links, many downstream nodes (reachable within two steps) or that bridge two clusters rank higher; with "AI review first", the AI also picks the central notes
2. **Find candidates**: starting from important nodes, find pairs that aren't linked but may be related: shared neighbors, a few steps apart, in different clusters, similar wording
3. **Judge each pair**: the AI decides whether there's a real relationship (cause and effect, same mechanism, mutual influence, contradiction, a method to borrow)
4. **Create findings**: confirmed pairs with enough confidence get a "🔍 finding" node between them, linked to both; its content has the finding, the reason, the AI's confidence and the existing path in the graph

You can set how many pairs to check, the max findings to create (only the most confident confirmed ones, so it doesn't create a flood), how many top nodes to start from, the max steps apart and the minimum confidence, or start only from activated nodes. The report lists each finding; click one to highlight that clue chain on the map (Esc to clear). Pairs already joined by a "🔍 finding" aren't checked again.

**Note**: findings are AI reasoning and **aren't guaranteed to be right**; check them yourself and delete any you don't need.

### What does "Authorize AI to operate" let the AI do? Is it safe? {#auto.authorize}
Keywords: authorize, revoke, permission, safety, delete, auto, 🤖, AI assistant, run automatically
Actions: action:evolve action:clue
Right-click a tab and choose "Authorize AI to operate" (it explains and asks first); 🤖 appears before the tab name. When you then run AI auto-process in that tab:

- **It can**: add nodes, add links, fill the content of AI-created nodes
- **It never**: deletes anything, or changes titles or content you wrote
- It only affects that tab; switching tabs or locking the tab stops the run
- The whole run is one undo step: Ctrl+Z (or "Undo this run" in the report) reverts all of it

When you ask the **AI assistant** to change the map in an authorized tab, steps within the same scope (adding nodes, links, link reasons, coloring, pinning, moving, coloring blocks, activating, and editing titles and content of AI-created nodes) **run right after the answer without clicks**; a note above the steps reports how many ran, and it's all one undo step. Deleting, unlinking, clearing blocks, changing your own content and tab operations still show buttons for you to click.

Authorization is stored in this computer's settings and isn't included in backups. Right-click the tab → "Revoke authorization" when you no longer need it.

### Why don't keys work while AI auto-process is running? {#auto.running}
Keywords: running, stop, keys not working, Ctrl+Z
While it runs, the AI is writing to the tab; undoing (Ctrl+Z) or switching tabs at the same time would conflict, so shortcuts are paused and only "Stop" in the dialog works. Stopping keeps what's done, and the report lets you undo the whole run.

## Personal knowledge base {#kb}

### What is the personal knowledge base? What is RAG? {#kb.what}
Keywords: personal knowledge base, knowledge base, RAG, retrieval-augmented generation, vector, embedding, keep long term
Actions: set:kb
**Off by default**: it needs a separate embedding model, so it's meant for advanced users. Turn on "Turn on the personal knowledge base" in "Settings → Personal knowledge base" and a step-by-step guide appears below. While it's off, the node panel hides "📚 Save to KB" and Q&A, Chat and the AI assistant don't search it; saved content is kept.

Save knowledge you want to keep long term to the "personal knowledge base". It doesn't belong to any tab; the whole app shares one. The technique is **RAG (Retrieval-Augmented Generation)**: an embedding model turns the content into vectors, and when you ask something the closest passages are found and given to the AI, which answers with citations.

You can save nodes, import files and folders, choose an embedding model, build the index, and try searches and manage the contents in "Settings → Personal knowledge base"; Q&A, Chat and the AI assistant search it before answering and cite their sources.

### How do I save a node to the knowledge base? What if I change it? {#kb.write}
Keywords: save to knowledge base, keep, bookmark, save again, changed, delete
Actions: set:kb
Select a node and click "📚 Save to KB" in the two rows of buttons at the bottom of the node panel. It saves a **copy** of the title and content at that moment:

- After saving, the button reads "📚 Saved"; if you change the node later, it turns into "📚 Save again" (its tooltip says it changed); click it to update. Each node has only one entry
- Deleting a node doesn't delete its knowledge base entry; delete entries in the list under "Settings → Personal knowledge base", where "Go to" jumps back to the original node
- File nodes (whose content is the file itself) are added with "Import files" in "Settings → Personal knowledge base"

**Where is it saved?** Without a sync folder, it's stored in the vault's database (vault.db), and full backups include it. **With a sync folder set**, it's written as a file in the sync folder's nodes subfolder (named "title (N-01)"; choose md, txt or json under "Settings → Personal knowledge base → Write nodes to local files"), so you can see it in File Explorer and edit or back it up yourself; if you edit the file, syncing updates the knowledge base. If you rename the node and save again, the file is renamed too.

### How do I import files or a whole folder into the knowledge base? {#kb.import}
Keywords: import files, import folder, pdf, docx, pptx, markdown, txt, page numbers, update, stop, skipped
Actions: set:kb
In "Settings → Personal knowledge base", under "Contents", click "Import files…" (multiple allowed) or "Import folder…" (including subfolders, up to 1000 files):

- Supports txt, md, csv, json, log, html, docx, pptx, xlsx and pdf. Images and scanned PDFs have no text and are skipped (use document analysis); each file can be up to 30 MB and 1 million characters
- Page numbers of PDFs and slides are kept, so results later show which page they came from; "Open file" in the list opens the original with the system's default program
- It stores the text extracted at the time. If the original changes, **import the same file again** to update it; it won't be duplicated
- Progress is shown while importing and you can click "Stop"; files already imported are kept. Afterwards, skipped files and the reasons are listed. With an embedding model chosen, indexing continues in the background
- Importing a folder skips hidden folders (names starting with .) and shortcuts

### What is a sync folder? How do I manage lots of files? {#kb.sync}
Keywords: sync folder, folder location, auto import, sync, update, remove, external drive, sync now, stop syncing, default location
Actions: set:kb
With many files, instead of importing them one by one, set a **sync folder** under "Settings → Personal knowledge base → Contents" and keep the files you want the AI to consult in it (subfolders included):

- It syncs once when you choose the folder; after that it **syncs automatically when the app starts**, or click "Sync now"
- New files are imported, changed files are updated, and deleted files are removed from the knowledge base; files aren't copied, they stay in your own folder
- If the folder can't be found (e.g. an external drive isn't connected), you're told and nothing is removed
- Synced entries are grouped in the list as "🔄 N from the sync folder"; entries you delete from the list aren't added back unless the file changes
- The "Import files…" and "Import folder…" dialogs also start in this folder
- When you "Change…" or "Stop syncing", you're asked whether to remove or keep the content synced from the old folder
- Like importing a folder, hidden folders (names starting with .) and shortcuts are skipped; up to 5000 files

### How do I manage lots of files? Can I exclude some folders? {#kb.manage}
Keywords: manage, manager, overview, group, filter, search, bulk, check, re-import, rebuild index, delete, problems, file not found, skipped, exclude, exclusion rules, drafts
Actions: set:kb
In "Settings → Personal knowledge base → Contents", click "Open manager…" to open the knowledge base manager (drag its edges to change the width):

- **Contents**: grouped by folder (relative paths inside the sync folder; entries saved from nodes are grouped by tab), and groups can be collapsed. Show only "From nodes / Imported files / Sync folder", or search titles, file names, paths or tabs. Click a row to check it, or the box before a group to check the whole group, then click "Re-import", "Rebuild index" or "Delete from knowledge base"
- **Problems**: lists "Files not found" (remove them all), "Files in the sync folder not in the knowledge base" (skipped or deleted by hand; retry them) and "Not indexed yet" (index them in one click)
- **Exclusion rules**: what not to sync from the sync folder, one per line, e.g. `drafts/` (folders named drafts), `*.log` (wildcards), `private/diary/` (a folder counted from the sync folder), `secret.md` (a file name). After "Save and sync", matching entries already in the knowledge base are removed

The settings page lists only the latest 30; see everything in the manager.

### I'm not sure how to write exclusion rules. What is "Ask AI to write rules"? {#kb.rulesai}
Keywords: ask AI to write rules, exclusion rules, write rules, helper, AI rules, copy rules
Actions: set:kb
Under "Exclusion rules" in the manager, click "🤖 Ask AI to write rules" to open a small chat window. Describe in your own words what you don't want synced (e.g. "Don't sync the drafts folder or any .log files"), and the AI writes the rules in the exclusion rule format and explains what each one excludes; you can follow up to change them. Click "⧉ Copy" next to the rules, paste them into the exclusion rules and click "Save and sync".

- It answers with the model chosen in "Settings → AI model"; the rules aren't applied until you paste and save them
- If a rule uses an unsupported form (! negation, a full path, a regular expression), a note appears below it
- **This feature only does one thing**: its prompt can't be changed under "AI prompts", and for anything other than exclusion rules the AI only replies "Sorry, I can only answer questions about exclusion rules."
- The conversation isn't saved; closing the window clears it

### What is an embedding model? How do I build the index? {#kb.model}
Keywords: embedding model, embedding, LLM, difference, nomic-embed-text, bge-m3, Chinese, download, getting started, setup guide, guide, Ollama, index, build index, rebuild index, search
Actions: set:kb
An embedding model only turns text into vectors (to compare how close meanings are); it doesn't answer questions, so it's chosen separately from the chat model (the LLM). The LLM reads content and answers questions, and is the one chosen in "AI model" settings; the knowledge base uses the embedding model to find the passages most related to your question, then hands them to the LLM. The "?" next to the settings heading explains this too.

With "Online service", the address and key from "AI model → Online service" are used by default. Some providers only offer LLMs and no embedding model (e.g. DeepSeek); turn off "Use the same online service as AI model" and enter the address and key of a service that has one. That key is only for the knowledge base and is also kept in Windows Credential Manager. **For Chinese content use bge-m3** (multilingual, about 1.2 GB); for mostly English content the smaller nomic-embed-text (about 274 MB) works well.

Turn on "Turn on the personal knowledge base" in "Settings → Personal knowledge base". The first time, if no embedding model is chosen, the "Embedding model guide" opens: it detects which embedding models Ollama and LM Studio have and which language your content is mostly in, then:

- **You already have an embedding model**: pick one and click "Use this model"
- **Ollama without an embedding model**: lists bge-m3 and nomic-embed-text (marking the one suggested for your content's language); pick one and click "Download and set up"
- **Ollama installed but not running**: open Ollama, then click "Detect again"; **no Ollama**: a button opens the official download page (embedding models are small and run fine without a dedicated graphics card)

Once set up, indexing starts in the background. Experienced users click "I'm an advanced user, I'll set it up myself" to choose on their own; you can reopen it any time with "🧭 Setup guide" next to "Getting started".

"Getting started" also checks each step and puts a button next to any step that isn't done:

1. **Is Ollama running**: if not, click "Open the Ollama download page", install and open it, then click "Check again"
2. **Download the suggested embedding model**: click "Download bge-m3" (nomic-embed-text is suggested when the content you've saved is mostly English; with no content yet the interface language decides); progress is shown, you can stop it, and it's needed only once
3. **Use it**: once downloaded it's selected automatically if no embedding model was chosen; you can change it under "Embedding model" below. Once chosen, any passages not yet indexed start indexing
4. **Build the index**: while passages remain unindexed, "Build index" sits next to the step; while indexing it shows progress and "Stop". After that, saving nodes, importing files or syncing the folder indexes in the background automatically

With LM Studio, search for and download an embedding model in LM Studio, load it, then choose it; with an online service, choose its embedding model (e.g. text-embedding-3-small). Type a sentence in "Try a search" to see what it finds and how similar it is.

After changing the embedding model the old vectors can't be used; click "Rebuild index".

### Is the knowledge base safe? Is it included in backups? {#kb.privacy}
Keywords: privacy, encryption, protected, backup, export, online, send
Actions: set:kb
- **Password-protected tabs can't be saved**: it would be an unencrypted copy. When a tab is encrypted, entries saved from it are removed from the knowledge base and note files written to the sync folder are deleted (you're told first)
- With a local embedding model (Ollama, LM Studio) the content never leaves this computer; with an online service, saved content and search text are sent to that service
- Passages found for Q&A, Chat and the AI assistant are given to the AI model that answers; if it's an online model, they're sent to that service too. Turn them off under "Where it's used" if you don't want that
- Full backups include the knowledge base content but not the vectors: after restoring, click "Build index" in Settings

### How do Q&A, Chat and the AI assistant use the knowledge base? Can I turn passages into nodes? {#kb.use}
Keywords: where it's used, Q&A, chat, AI assistant, source, citation, K1, add to tab, open file, go to node, passages per search, similarity
Actions: set:kb
With an embedding model chosen and the index built, Q&A, Chat and the AI assistant **first search the knowledge base with your question** before answering, and give the AI the most relevant passages (unrelated ones are skipped) with their sources:

- Cited places in the answer are marked with sources like "〔📚 file p.3〕", and "📚 Personal knowledge base" below the answer lists the passages used and how similar they are; if none were cited, the list is collapsed and says how many were consulted
- Click "**Add to tab**" on a passage to add it to the current tab as a node (imported files get the original file and page attached as the source, which you can open later), or "Open file" / "Go to node" to go back to where it came from
- The AI assistant can also turn passages into nodes when you ask (like other steps, you confirm with a button and can undo with Ctrl+Z)
- Chat history keeps readable source text; the "Add to tab" buttons only appear under the answer in that session
- In "Settings → Personal knowledge base → Where it's used" you can turn it off separately for Q&A, Chat and the AI assistant, and set how many passages to fetch (1–100, 5 by default, about 600 characters each; local models have limited context, so don't use too many). Above the chat input, "📚 Also search the knowledge base" has a checkbox to turn it on or off for chat, and you can click the passage count to change it
- The Q&A panel has the same "📚 Also search the knowledge base" checkbox and passage count below its scope; when the current tab has no notes, Q&A can answer from the knowledge base alone

## AI assistant {#assist}

### What does the AI assistant do? {#assist.what}
Keywords: AI assistant, assistant, how to, tutorial, guide
Actions: action:assist
The AI assistant, right of "⚙ Settings" in the toolbar, answers questions about how to use this app. It first finds related entries in this help, then has the AI write an answer; buttons under the answer open the right feature directly, and the help entries it relied on are listed so you can read the original.

### Can the AI assistant see my notes? {#assist.privacy}
Keywords: privacy, note content, see, read, scope
Normally it only sees the **IDs, titles and grid coordinates of the current tab's nodes** (and which are pinned), plus the colored blocks, so it can operate on and move the nodes you name. It never sees their content. It also knows the interface state: the tab's name, whether it's locked, how many nodes and tabs there are, whether a password is set, which AI model is used and the current mode.

Only the nodes you **name** in your question (by ID or full title, up to 3) have their content sent along, so it can rewrite or extend them, e.g. "Rewrite N-03's content more concisely". A follow-up like "shorter" reuses the nodes named in the previous question. File nodes' content is never sent.

When the tab is locked, no titles, coordinates or content are given. Ask about note content in "Q&A" or "Chat".

### Will the assistant operate the app for me? {#assist.run}
Keywords: run, automatic, buttons, confirm, do it for me
Not in tabs you haven't authorized: it only puts buttons under its answer, and nothing runs until you click one (in a tab authorized for AI, adding and filling steps run directly; see "Authorize AI to operate"):

- At most 20 steps per answer (several nodes getting the same change count as one); if more are needed, the assistant does the first 20 and tells you to say "continue" for the rest
- "Steps": one button per step (e.g. "⌁ Link N-01 ↔ N-05"); click them in order and finished ones are checked; each step is its own undo step (Ctrl+Z), even when it changes several nodes. Renaming, reordering, duplicating or deleting tabs can't be undone
- Steps that rewrite or extend content show the new content under the button, so you can read it before clicking
- Steps whose node can't be found (unknown ID or title) are disabled with the reason
- Deleting a node, deleting a tab, Clear page and Import backup, which delete or replace data, ask for confirmation again

### Can the AI assistant change the map for me? {#assist.ops}
Keywords: operate, do it for me, add node, link, rename, color, pin, delete, switch tab, edit content, rewrite, extend, batch, move, coordinates, block, background, link reason, deactivate, rename tab, delete tab, duplicate tab, question, cause, solution, fishbone, tree, status, relation type, code node
Actions: action:assist
Yes. Just say what you want, e.g. "Add a node called 'Machine learning' linked to N-03", "Make N-01, N-03 and N-07 blue", "Rewrite N-05's content more concisely", "Move N-02 next to N-08", "Color blocks 0,0 to 2,1 green", "Rename the 'Work' tab to 'Projects'". The assistant lists the steps, one button each. Available operations:

- Nodes: add (optionally with content), **add a code node** (e.g. "Make a code node that computes the primes below 10000"; indentation is kept as is), rename, **rewrite or extend content**, color (cyan, green, pink, yellow, blue, purple, orange, white), pin, unpin, activate, deactivate, show on the map, delete
- Links: link, unlink, write the reason for a link
- Position: **pin at a given grid cell** (the X, Y shown at the top of the screen), or **pin in a free cell next to another node**
- Block background: color or clear given blocks, written as block coordinates (BLOCK x,y at the top of the screen), a range (0,0~2,1) or "the block N-05 is in"
- Tabs: search, switch, add, rename, reorder, duplicate, delete (password-protected tabs can't be duplicated or deleted)
- Problem solving: add a **question** node; grow **causes and solutions** from a question or cause, and **sub-questions** from a question (linked with the right relation automatically); change the **status** of a question or solution; change an existing link to "related / cause / solves / sub-question"; **lay out a fishbone** with a question as the head or **a tree** with it as the root

For example, say "Build a fishbone so I can see it" or "Analyze why the cake collapsed and lay it out as a fishbone": the assistant lists the steps (add the question, add a few causes, lay out the fishbone), and clicking them in order does it. The assistant can see whether each node is a question, cause or solution, and its current status.

When several nodes get the same change, the assistant writes it as **one step** (e.g. "🎨 Color N-01, N-03, N-07 (3 nodes) blue"): one click does them all, and it's a single undo step. Linking one node to several others works the same way.

Hover over a step button to mark that step's target on the map: nodes get a dashed circle (just like the index list); links are drawn as a solid white line, with a red ✕ in the middle when they will be removed; the target cell or the blocks to color get a dashed frame. Check it's the right target before clicking.

Naming nodes by ID (N-03) or full title works best; if your request is vague, the assistant should ask first. To group and color the whole tab by content, or to fill short content, it gives you the "AI layout" and "Fill short content" buttons.

### Can the AI assistant lock tabs or change my password? {#assist.security}
Keywords: lock, unlock, password, protect, encrypt, security, operate
Actions: action:lockMgr
No, and it never will. Security operations such as locking, unlocking, setting or changing the password, protecting tabs and exporting encrypted tabs must always be done by you; the assistant only explains how and gives you a button to open "Password & lock". It also can't duplicate or delete password-protected tabs.

This avoids misunderstandings, and stops text hidden in notes or imported content from steering the AI toward your password and encrypted data.

### Can I use the assistant without AI set up? {#assist.noai}
Keywords: no AI, not set up, offline, without AI
Yes. Without an AI model it lists the most related help entries and their feature buttons; once a model is set up, the AI writes the answers.

### Is the assistant conversation saved? {#assist.history}
Keywords: save, history, clear, record
No. It lives only while the app is open; "Clear" or closing the app removes it, and you can ask follow-up questions in the meantime. Its prompts and AI parameters are on the "AI assistant" tab of "Settings → AI prompts", and its usage appears as "AI assistant" in Token usage.

## Personalization {#custom}

### How do I change the theme colors? {#custom.theme}
Keywords: theme, colors, neon, amber, forest, sakura, office, paper
Actions: set:theme
Choose a built-in theme in "Settings → Theme": Neon, Amber, Forest, Sakura (dark), Office, Paper (light).

### Can I make my own color theme? {#custom.mytheme}
Keywords: custom theme, colors, palette
Actions: set:theme
Yes. In "Settings → Theme" click "+ New custom theme from the current one", then adjust the accent, secondary, link, path & alert, delete & error, activation, text and background colors, and choose a dark or light style. Up to 20 custom themes; built-in themes can't be edited directly.

### How do the "☆ Custom" toolbar buttons work? {#custom.quick}
Keywords: custom buttons, shortcut buttons, toolbar
Actions: set:quick
Between "100%" and "More" in the toolbar there are 0–16 custom buttons (2 by default). Click an unassigned button, or right-click any of them, to choose its function; change how many there are in "Settings → Custom buttons".

### Where are the settings? {#custom.settings}
Keywords: settings, preferences, options
Actions: action:settings
Click "⚙ Settings" in the toolbar. Categories are on the left (Appearance, Theme, Language, Environment, AI model, AI prompts, Chat history, Password & lock, Custom buttons, Help) and their content on the right; Esc closes it. To just ask how to do something, use the AI assistant next to it.

### Where can I read this help? {#custom.help}
Keywords: help, guide, Q&A, questions, tour, tutorial, walkthrough
Actions: set:help action:tour
Browse and search this Q&A in "Settings → Help". Questions tied to a feature have buttons below them that open that feature directly.

"▶ Start guided tour" at the top of the Help page walks you through the screen: it highlights each area step by step and explains it; ← → to move, Esc to end, and "Read more" on each step jumps to the matching question.
