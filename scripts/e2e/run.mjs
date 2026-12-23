// 端對端測試：node scripts/e2e/run.mjs [名稱的一部分]
// 先用 npm run e2e:build 建立測試用的程式（開發版，畫面打包在裡面）。
// 每個劇本在自己的暫存資料夾裡跑，通過就刪掉；失敗時留下資料夾方便檢查。
import { launched, removeDir } from "./lib.mjs";
import { scenarios } from "./scenarios.mjs";

const filter = process.argv[2] ?? "";
let failed = 0;
for (const s of scenarios.filter((x) => x.name.includes(filter))) {
  const t0 = Date.now();
  try {
    const dirs = [await s.run()].flat();
    console.log(`✓ ${s.name}（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
    for (const d of dirs) removeDir(d);
  } catch (e) {
    failed++;
    console.log(`✗ ${s.name}\n  ${String(e.stack ?? e).split("\n").join("\n  ")}`);
    for (const a of launched) console.log(`  資料夾：${a.dir}`);
  }
  for (const a of launched.splice(0)) if (a.child.exitCode === null) await a.kill();
}
console.log(failed ? `\n${failed} 個失敗` : "\n全部通過");
process.exit(failed ? 1 : 0);
