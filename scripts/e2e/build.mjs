// 建立端對端測試用的程式：開發版（認得 NEUROVAULT_TEST_DIR）、畫面打包在裡面，
// 輸出到 src-tauri/target-e2e/，不影響平常 tauri dev 用的 target/。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const r = spawnSync("npx", ["tauri", "build", "--debug", "--no-bundle"], {
  cwd: root,
  stdio: "inherit",
  shell: true,
  env: { ...process.env, CARGO_TARGET_DIR: path.join(root, "src-tauri", "target-e2e") },
});
process.exit(r.status ?? 1);
