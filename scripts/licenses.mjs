// 第三方授權：檢查與產生授權聲明。
//
//   node scripts/licenses.mjs check   檢查會打包進程式的 npm 套件與 pdf.js 資源的授權（不合格就失敗）
//   node scripts/licenses.mjs         產生 src-tauri/licenses/THIRD_PARTY_LICENSES.html（npm＋Rust，Rust 部分用 cargo-about）
//
// 規則見 CONTRIBUTING.md「Dependencies」；Rust 端的自動檢查是 src-tauri/deny.toml（cargo-deny）。
// 只算 package.json 的 dependencies（會打包進程式的），devDependencies 不影響成品。
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const NM = path.join(ROOT, "node_modules");
const OUT = path.join(ROOT, "src-tauri", "licenses", "THIRD_PARTY_LICENSES.html");

/** 可以直接用的授權（和 deny.toml 一致，另加字型的 OFL） */
const ALLOW = new Set([
  "MIT", "MIT-0", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Zlib", "Unlicense",
  "CC0-1.0", "Unicode-3.0", "Unicode-DFS-2016", "MPL-2.0", "OFL-1.1", "0BSD",
]);

/** SPDX 運算式是否允許：「A OR B」任一個可以就好，「A AND B」都要可以 */
export function allowed(expr) {
  const s = String(expr ?? "").replace(/[()]/g, " ").trim();
  if (!s) return false;
  return s.split(/\s+OR\s+/i).some((alt) => alt.split(/\s+AND\s+/i).every((id) => ALLOW.has(id.trim())));
}

/**
 * 列在 dependencies 裡、但不會打包進程式的套件（只給套件自己的命令列工具用）。
 * 新增一筆前先確認：程式碼的 import 不會用到它（建置後在 dist/ 裡搜尋不到）。
 */
const NOT_BUNDLED = {
  argparse: "markdown-it 的命令列工具（bin/）才用到",
};

const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const licenseOf = (pkg) => (typeof pkg.license === "string" ? pkg.license : pkg.license?.type ?? (pkg.licenses ?? []).map((l) => l.type).join(" OR "));

/** 從 dependencies 一路往下找所有會打包的套件（不含 optional 與 peer） */
function prodPackages() {
  const seen = new Map();
  const walk = (name, from) => {
    // 先找巢狀的 node_modules，再找最上層的
    const dirs = [path.join(from, "node_modules", name), path.join(NM, name)];
    const dir = dirs.find((d) => fs.existsSync(path.join(d, "package.json")));
    if (!dir) throw new Error(`找不到套件 ${name}（先執行 npm install）`);
    const pkg = readJson(path.join(dir, "package.json"));
    if (NOT_BUNDLED[pkg.name]) return;
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) return;
    seen.set(key, { name: pkg.name, version: pkg.version, license: licenseOf(pkg), dir });
    for (const d of Object.keys(pkg.dependencies ?? {})) walk(d, dir);
  };
  for (const d of Object.keys(readJson(path.join(ROOT, "package.json")).dependencies ?? {})) walk(d, ROOT);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** 套件資料夾裡的授權檔全文 */
function licenseTexts(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^(licen[sc]e|copying|notice)/i.test(f) && !/\.spdx$/i.test(f))
    .map((f) => fs.readFileSync(path.join(dir, f), "utf8").trim());
}

/**
 * pdf.js 另外附帶、由 scripts/copy-pdfjs-assets.mjs 複製進程式的資源（字型對照表、字型、wasm 解碼器、色彩描述檔）。
 * LiberationSans 字型是 GPL-2.0（附字型例外），照規定不打包，複製時就略過（見 copy-pdfjs-assets.mjs）。
 */
export const PDFJS_ASSETS = [
  { dir: "cmaps", what: "Adobe CMap（中日韓字型對照表）", license: "BSD-3-Clause", files: ["LICENSE"] },
  { dir: "standard_fonts", what: "Foxit 標準字型", license: "BSD-3-Clause", files: ["LICENSE_FOXIT"] },
  { dir: "wasm", what: "OpenJPEG 解碼器", license: "BSD-2-Clause", files: ["LICENSE_OPENJPEG", "LICENSE_PDFJS_OPENJPEG"] },
  { dir: "wasm", what: "JBIG2 解碼器（PDFium）", license: "BSD-3-Clause", files: ["LICENSE_JBIG2", "LICENSE_PDFJS_JBIG2"] },
  { dir: "wasm", what: "qcms 色彩管理", license: "MIT", files: ["LICENSE_QCMS", "LICENSE_PDFJS_QCMS"] },
  { dir: "iccs", what: "ICC 色彩描述檔", license: "CC0-1.0", files: ["LICENSE"] },
];
/** 不打包的 pdf.js 資源（授權不合規定） */
export const PDFJS_EXCLUDE = /^LiberationSans|^LICENSE_LIBERATION$/;

function check() {
  const bad = prodPackages().filter((p) => !allowed(p.license));
  for (const p of bad) console.error(`✘ ${p.name}@${p.version}：${p.license || "沒有標示授權"}`);
  // 已經複製進 public/ 的 pdf.js 資源不能有被排除的檔案
  const pub = path.join(ROOT, "public", "pdfjs");
  const leaked = fs.existsSync(pub) ? fs.readdirSync(pub, { recursive: true }).filter((f) => PDFJS_EXCLUDE.test(path.basename(String(f)))) : [];
  for (const f of leaked) console.error(`✘ public/pdfjs/${f}：授權不合規定，不能打包（重新執行 npm run assets）`);
  if (bad.length || leaked.length) process.exit(1);
  console.log(`npm 套件授權檢查通過（${prodPackages().length} 個會打包的套件）`);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * crates.io 的套件裡沒有附授權檔的套件：用官方儲存庫（該版本的 commit）的授權檔原文。
 * 新增一筆：把檔案放進 src-tauri/licenses/upstream/。
 */
const UPSTREAM = {
  "alloc-stdlib": "alloc-stdlib.txt", // github.com/dropbox/rust-alloc-no-stdlib
  "webview2-com": "webview2-com.txt", // github.com/wravery/webview2-rs
  "webview2-com-macros": "webview2-com.txt",
  "webview2-com-sys": "webview2-com.txt",
};
/** 通用範本的空白欄位（Apache-2.0 附錄的 [yyyy] 是授權原文的一部分，不算） */
const PLACEHOLDER = /<(year|owner|copyright holders?)>/i;

/** cargo-about 認不出授權檔時會套用沒有著作權人的通用範本；改用套件自己附的（或 UPSTREAM 的）授權檔 */
function realTexts(crate) {
  if (UPSTREAM[crate.name]) return [fs.readFileSync(path.join(path.dirname(OUT), "upstream", UPSTREAM[crate.name]), "utf8").trim()];
  const all = licenseTexts(path.dirname(crate.manifest_path));
  // 「A OR B」選了 MIT／BSD 時不用附 Apache 全文；「A AND B」兩份都要
  const texts = / AND /.test(crate.license) ? all : all.filter((t) => !/^\s*Apache License/i.test(t));
  return texts.length ? texts : all;
}

/** Rust 套件的授權：cargo-about 依 src-tauri/about.toml 收集，同樣的授權文字合成一段 */
function rustSections() {
  let json;
  try {
    json = execFileSync("cargo", ["about", "generate", "--fail", "--format", "json"], { cwd: path.join(ROOT, "src-tauri"), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] });
  } catch (e) {
    console.error("cargo-about 執行失敗。沒有安裝的話：cargo install --locked cargo-about");
    process.exit(1);
  }
  const groups = new Map();
  const add = (name, text, crate) => {
    const key = text.replace(/\s+/g, " ").trim();
    if (!groups.has(key)) groups.set(key, { name, text, crates: new Map() });
    groups.get(key).crates.set(`${crate.name} ${crate.version}`, crate);
  };
  for (const l of JSON.parse(json).licenses) {
    for (const { crate } of l.used_by) {
      if (!PLACEHOLDER.test(l.text)) add(l.name, l.text, crate);
      else for (const text of realTexts(crate)) add(crate.license, text, crate);
    }
  }
  const list = [...groups.values()];
  const bad = list.filter((g) => PLACEHOLDER.test(g.text));
  const missing = JSON.parse(json).crates.map((c) => `${c.package.name} ${c.package.version}`).filter((k) => !list.some((g) => g.crates.has(k)));
  if (bad.length || missing.length) {
    for (const g of bad) console.error(`✘ 沒有著作權人的範本：${[...g.crates.keys()].join("、")}（把官方授權檔放進 licenses/upstream/ 並登記在 UPSTREAM）`);
    for (const k of missing) console.error(`✘ 沒有授權文字：${k}`);
    process.exit(1);
  }
  const mpl = new Map(list.filter((g) => /Mozilla/.test(g.name)).flatMap((g) => [...g.crates]));
  const src = [...mpl.values()].map((c) => `<a href="https://crates.io/crates/${c.name}/${c.version}">${esc(c.name)} ${esc(c.version)}</a>`).join(", ");
  return (
    `<p>The following packages are used unmodified under the Mozilla Public License 2.0. Their source code is available from crates.io: ${src}.<br>上列套件依 MPL-2.0 授權、未經修改使用，原始碼可在 crates.io 連結取得。</p>\n` +
    list.map((g) => `<section><h3>${esc(g.name)}</h3>\n<p class="used">${[...g.crates.keys()].map(esc).join(", ")}</p>\n<pre>${esc(g.text)}</pre></section>`).join("\n")
  );
}

function generate() {
  check();
  const npm = prodPackages()
    .map((p) => {
      const texts = licenseTexts(p.dir);
      return `<section><h3>${esc(p.name)} ${esc(p.version)}</h3><p class="lic">${esc(p.license)}</p>${texts.map((t) => `<pre>${esc(t)}</pre>`).join("")}</section>`;
    })
    .join("\n");
  const pdfDir = path.join(NM, "pdfjs-dist");
  const assets = PDFJS_ASSETS.map(
    (a) =>
      `<section><h3>${esc(a.what)}（pdfjs-dist/${a.dir}）</h3><p class="lic">${esc(a.license)}</p>${a.files
        .map((f) => `<pre>${esc(fs.readFileSync(path.join(pdfDir, a.dir, f), "utf8").trim())}</pre>`)
        .join("")}</section>`,
  ).join("\n");
  const rust = rustSections();
  const html = `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><title>Third-party licenses</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#222;background:#fff}
h1{font-size:22px}h2{font-size:18px;margin-top:40px;border-bottom:1px solid #ccc}h3{font-size:15px;margin:24px 0 4px}
.lic{color:#555;margin:0 0 6px}.used{color:#555;font-size:12px}pre{white-space:pre-wrap;background:#f5f5f5;padding:10px;font-size:12px;max-height:320px;overflow:auto}</style></head>
<body><h1>Third-party licenses / 第三方授權</h1>
<p>This program includes the following third-party software. 本程式包含下列第三方軟體。</p>
<h2>JavaScript (npm)</h2>
${npm}
<h2>pdf.js resources</h2>
${assets}
<h2>Rust (crates.io)</h2>
${rust}
</body></html>
`;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(`已產生 ${path.relative(ROOT, OUT)}（${Math.round(html.length / 1024)} KB）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  if (process.argv[2] === "check") check();
  else generate();
}
