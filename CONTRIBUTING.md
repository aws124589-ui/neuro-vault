# Contributing

Ideas, bug reports and pull requests are welcome. This is a spare-time project, so replies aren't guaranteed and issues may go unanswered. If you need a change, feel free to fork.

When you report a bug, include your Windows version, the app version and the steps to reproduce it. **Don't attach your vault, a backup or an API key.** Report security problems privately through the repository's Security tab rather than in a public issue.

## Checks

```sh
npx tsc --noEmit -p .          # types
npm test                       # frontend tests
cd src-tauri && cargo test --lib   # backend tests
npm run license:check          # needs cargo-deny
npm run e2e:build && npm run e2e   # end-to-end, needs cargo-about
```

The end-to-end tests run the real app in temporary folders and never touch your own vault. `npm run tauri dev` **does** use your real vault.

## Ground rules

1. **One entry point for AI.** The frontend calls AI only through `src/ai/client.ts`, and only `src-tauri/src/ai/` sends requests.
2. **One entry point for data.** The frontend reads and writes through `src/data/api.ts`.
3. **No secrets on disk.** API keys go in the operating system's credential store.
4. **Data format changes start in the spec.** Before changing the schema, save a fixture of the current version with `cargo test make_upgrade_fixture -- --ignored`, then update [docs/data-format.md](docs/data-format.md), then the code. Every past version must still upgrade cleanly.
5. **Both languages, always.** UI text uses `t()` or `data-i18n`, prompts use `pt()`, and Rust messages use `tr!` or `trf!`. The app defaults to English, but the Traditional Chinese dictionary defines the keys, and a key missing from English fails the build.
6. **Keep the help in step.** Any change to a feature updates `src/help/qa.en.md` and `src/help/qa.zh-TW.md` in the same commit.
7. **Use theme colors.** CSS uses the theme variables and the canvas uses `palette()`.

[docs/architecture.md](docs/architecture.md) (Traditional Chinese) maps the code and lists the registries to extend.

## Dependencies

Check the license before adding a package that ships with the app:

- **Fine:** MIT, Apache-2.0, BSD, ISC, Zlib, Unlicense, CC0, Unicode, OFL (fonts), MPL-2.0 (unmodified)
- **Not accepted:** GPL, AGPL, and paid or proprietary packages
- **Avoid:** LGPL

For "A OR B" licenses, either option may qualify. After changing dependencies, run `npm run licenses` to regenerate the notice.
