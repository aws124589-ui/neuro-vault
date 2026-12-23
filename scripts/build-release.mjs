// Builds the Windows installer without leaking this machine's paths:
// rustc embeds source paths in panic messages, so the home and project folders are remapped.
// Extra arguments go to `tauri build`.
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cargoHome = process.env.CARGO_HOME ?? path.join(os.homedir(), ".cargo");
// The last matching prefix wins, so go from general to specific
const flags = [[os.homedir(), "~"], [cargoHome, "cargo"], [root, "."]].map(([from, to]) => `--remap-path-prefix=${from}=${to}`);
const r = spawnSync(process.execPath, [path.join(root, "node_modules/@tauri-apps/cli/tauri.js"), "build", "--bundles", "nsis", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") },
});
process.exit(r.status ?? 1);
