// 把 pdf.js 需要的資源（中日韓字型對照表、標準字型、wasm 解碼器、色彩描述檔）
// 從 node_modules 複製到 public/pdfjs/，開發與建置時由 Vite 提供。
// 這些檔案可以隨時重新產生，所以不放進 git（見 .gitignore）。
// 授權不合規定的檔案（LiberationSans 字型，GPL-2.0）不複製，已經在的也刪掉；見 scripts/licenses.mjs。
// 少了它，沒有內嵌字型、用 Helvetica 的 PDF 會改用系統字型顯示，抽文字不受影響。
import fs from "node:fs";
import path from "node:path";
import { PDFJS_EXCLUDE } from "./licenses.mjs";

const src = path.resolve("node_modules/pdfjs-dist");
const dst = path.resolve("public/pdfjs");
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  const from = path.join(src, dir);
  const to = path.join(dst, dir);
  if (!fs.existsSync(from)) continue;
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    if (PDFJS_EXCLUDE.test(f)) fs.rmSync(path.join(to, f), { force: true });
    else fs.copyFileSync(path.join(from, f), path.join(to, f));
  }
}
console.log("pdf.js 資源已複製到 public/pdfjs/");
