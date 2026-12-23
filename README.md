# NEURO//VAULT

**Neural Knowledge Vault**: a mind-map app that turns what you know into glowing nodes, linked into a network. Notes, documents and AI chats become a graph where you can **see how things relate** and **trace every source**.

![12 notes growing into 312, then sorted into 12 topic trees](docs/media/evolve.gif)

*12 notes about cake, 1 minute 41 seconds later. No bakers were consulted. ([Settings used](docs/guide.md#evolve-data))*

**[Download for Windows](https://github.com/aws124589-ui/neuro-vault/releases/latest)** · **[User guide](docs/guide.md)** · **[Video, 3.5 min](docs/media/demo.mp4)** · **[Build from source](#build-from-source)**

> **Status: 0.9.255, pre-1.0.** Windows only for now. Export a backup regularly while the project is still moving.

## What it does

**Knowledge graph**
- Notes are color-coded nodes you can link freely; links can be plain or directional, with a relation type
- Every node has its own page, with Markdown and code highlighting
- When a note mentions another node, the mention becomes a link in that node's color
- Tabs, each with its own graph, plus search across all unlocked tabs
- Note mode for long-form reading and writing in Markdown
- Problem solving with question, cause and solution nodes, laid out as fishbone or tree diagrams
- Undo and redo, multi-select, filters, pinning, block coloring and keyboard navigation

**Sources you can check**
- Citations point to a PDF page, slide, sheet or chat message, and one click opens the original
- Built-in PDF viewer

**AI, if you want it** (bring your own model; none is bundled)
- Local models through [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai), or any OpenAI-compatible online service
- **Evolve data:** grow a handful of notes into a whole map, with many requests running at once
- Sort hundreds of notes into topics by meaning, using an embedding model
- Turn documents into a map: PDF, Word, PowerPoint, Excel, text and images (images and scans need a vision model)
- Ask questions and see the cited notes light up on the graph
- Chat with your notes and build the graph as you go
- Import conversations exported from ChatGPT, Claude, Gemini and Grok, or paste them from other services
- Optional personal knowledge base (RAG) with your choice of embedding model
- Edit the prompts, or turn AI off entirely and use it as a plain note tool

**Your data stays yours**
- Everything lives in a SQLite database on your computer
- Full JSON export and import, in a [documented format](docs/data-format.md)
- Optional per-tab encryption: AES-256-GCM with an Argon2id-derived key

The interface is available in English (default) and Traditional Chinese. Switch in **Settings → Language**.

## See it work

| | |
|---|---|
| ![Q&A lighting up its reasoning path](docs/media/qa.gif)<br>**Q&A** cites your notes and lights up its reasoning. | ![Chat growing draft nodes](docs/media/chat.gif)<br>**Chat** drafts new notes while you talk. |
| ![A PDF becoming a map with page sources](docs/media/documents.gif)<br>**Documents** become maps that remember the page. | ![An answer citing a PDF page](docs/media/knowledge-base.gif)<br>**Your own files** back up the answers. |
| ![Problem solving mapping causes and fixes](docs/media/problem.gif)<br>**Problem solving** maps causes and fixes. | ![Clue reasoning highlighting a hidden link](docs/media/clue.gif)<br>**Clue reasoning** looks for links you missed. |

More in the [guide](docs/guide.md): note mode with a tutor, deep fill, and an assistant that builds diagrams from one sentence.

Waiting time in the clips is sped up. The [guide](docs/guide.md#how-the-clips-were-made) explains how they were recorded.

## About this project

I just wanted a place to see what's on my mind, whenever I want, so I don't have to carry it all in my head. I'd heard there's research saying that getting thoughts out of your head lightens the mental load, so I tried building something for it.

It started as a single HTML file. Then I kept adding things, especially around AI. How you use the AI is up to you: run a model locally, connect an API, or leave it off.

About three weeks of spare time and 253 commits later (they live in a private repo; this one starts fresh), it's a desktop app with encryption, a PDF viewer, an AI assistant and drifting nodes that contribute nothing to productivity but look great doing it.

I built it with [Claude Code](https://claude.com/claude-code). I had the ideas and the opinions; Claude did most of the typing.

**A few honest answers**

- **Do I need a glowing knowledge graph?** No. A text file works fine. It just doesn't glow.
- **Why is it full of cake?** Every demo needs sample data, and cake beats quarterly reports.
- **What does 0.9.255 mean?** `0` means not officially finished, `9` means nearly, and `255` counts the changes so far, including the ones in the private repo. No deeper meaning was found.
- **Is there a roadmap?** There's a mood. I work on it when I feel like it.
- **Will you maintain it?** Maybe. This is a hobby, so issues may go unanswered. Ideas and discussion are welcome, and so are forks.

## Privacy

- The app doesn't upload your notes on its own.
- With a **local** model, AI requests go only to the local server you configured.
- With an **online** service, the content needed for each request (such as note text, document text or images) is sent to the provider you chose. The same applies to online embedding services.
- API keys are stored in Windows Credential Manager, never in settings files or backups.
- Encryption protects locked tabs. Unlocked tabs are held in memory as plain text, and original files you attach are not encrypted. A short numeric PIN will not withstand someone who copies your files, so use the strong option for sensitive data. A forgotten password can't be recovered.

## Install

Download the installer from [Releases](https://github.com/aws124589-ui/neuro-vault/releases/latest) and run it. You need Windows 10 or 11.

It isn't code-signed, so Windows SmartScreen may warn you. If you downloaded it from this repository, choose **More info → Run anyway**.

## Build from source

You need:

- Windows 10 or 11 with the WebView2 runtime
- [Node.js](https://nodejs.org) 22.12 or later
- [Rust](https://rustup.rs) (stable) and the Microsoft C++ Build Tools; see the [Tauri prerequisites](https://tauri.app/start/prerequisites/)

```sh
npm ci
npm run tauri dev
```

To build the installer, also install `cargo-about`, which generates the third-party license notice:

```sh
cargo install --locked cargo-about
npm run release
```

The installer is written to `src-tauri/target/release/bundle/nsis/`. It is not code-signed, so Windows SmartScreen may show a warning.

> The development build and the installed app share the same vault, in `%APPDATA%\io.github.aws124589-ui.neurovault`. Back up before you experiment.

## Set up AI

On first launch, a setup guide checks your graphics memory and any local AI servers, then suggests what to do next. You can skip it and open it later from **Settings → Environment**.

## Documentation

- [User guide](docs/guide.md), with clips of every main feature
- In the app: **Settings → Help** (source: [`src/help/qa.en.md`](src/help/qa.en.md))
- [Contributing](CONTRIBUTING.md)
- [Architecture](docs/architecture.md) and [data format](docs/data-format.md), currently in Traditional Chinese

Code comments, test names and script output are also mostly in Traditional Chinese.

## Built with

- **Interface:** TypeScript, CSS and HTML
- **Desktop backend:** Rust, with Tauri 2
- **Database:** SQLite

All packages bundled with the app allow commercial use. The main ones:

| Package | Used for | License |
|---|---|---|
| Tauri | Desktop framework | Apache-2.0 or MIT |
| pdf.js | Reading PDFs | Apache-2.0 |
| markdown-it | Rendering Markdown | MIT |
| DOMPurify | Sanitizing HTML | MPL-2.0 or Apache-2.0 |
| highlight.js | Code highlighting | BSD-3-Clause |
| fflate, zip | Decompression | MIT |
| rusqlite | Database access | MIT |
| argon2, aes-gcm, zeroize | Encryption | MIT or Apache-2.0 |
| keyring | Storing API keys | MIT or Apache-2.0 |
| reqwest | Networking | MIT or Apache-2.0 |
| tokio | Async runtime | MIT |
| Orbitron, Share Tech Mono | Fonts | OFL-1.1 |

`selectors`, `cssparser`, `cssparser-macros`, `dtoa-short` and `option-ext` are used unmodified under MPL-2.0; their source is available on [crates.io](https://crates.io). The full list and license texts are in [`THIRD_PARTY_LICENSES.html`](src-tauri/licenses/THIRD_PARTY_LICENSES.html).

## Known limitations

- Only Windows is supported and tested.
- Attachments store a path to the original file; copying files into the vault isn't implemented yet.
- There is no automatic update.

## License

© 2026 aws124589. Released under the [MIT License](LICENSE). Third-party packages and fonts keep their own licenses.

NEURO//VAULT is an independent project and is not affiliated with the AI services and products named above.
