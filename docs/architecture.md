# 程式地圖（開發用）

> **僅供開發記錄使用，不進產品。** `docs/` 沒有被任何程式碼 import，也不在 `tauri.conf.json` 的 `bundle.resources` 裡，不會打包進安裝檔。
> 產品裡的說明文字在 `src/help/qa.*.md`（會打包），不要把這份的內容搬過去。
>
> 開工前的閱讀順序：`CONTRIBUTING.md`（原則）→ 這份（程式在哪裡）→ `docs/data-format.md`（改資料結構前）。

## 1. 整體

```
畫面（src/ui/*）
  ↕ hooks（main.ts 把各模組接起來）
圖編輯器 src/app/graph-editor.ts（記憶體中的圖、復原、存檔時機）
  ↕
前端資料入口 src/data/api.ts ──invoke──▶ Rust src-tauri/src/commands.rs ──▶ store/*.rs ──▶ SQLite（vault.db）
前端 AI 入口 src/ai/client.ts ──invoke──▶ Rust ai_commands.rs ──▶ ai/mod.rs ──▶ Ollama／LM Studio／線上 API
```

- **前端**：Vite＋TypeScript，沒有 UI 框架。`src/ui/shell.ts` 寫死整個畫面的 HTML 骨架，各 `ui/*.ts` 用 `$("id")` 接手自己的區塊。
- **後端**：Tauri 2＋Rust。資料庫、加密、檔案、AI 請求、用量統計都在 Rust。
- **兩個唯一入口**（開發原則 2）：前端讀寫資料只經過 `src/data/api.ts`；呼叫 AI 只經過 `src/ai/client.ts`（真正發請求的是 Rust 的 `src-tauri/src/ai/`）。
- **資料位置**（Windows）：`%APPDATA%\io.github.aws124589-ui.neurovault\`
  - `vault\vault.db`：知識庫（SQLite）；`vault\files\`：複製進知識庫的檔案（還沒實作）
  - `settings.json`：介面設定（不屬於知識，不進備份）
  - `usage.json`：AI 用量統計
  - API 金鑰在 Windows 認證管理員，不在檔案裡

## 2. 資料夾

### 根目錄
| 位置 | 用途 |
|---|---|
| `docs/` | 開發文件：`data-format.md` 資料格式規格、這份地圖。**不進產品** |
| `public/pdfjs/` | pdf.js 的資源（`npm run assets` 產生，不進 git） |
| `scripts/` | 建置腳本：`licenses.mjs`（授權檢查與聲明）、`copy-pdfjs-assets.mjs` |
| `scripts/dev/` | 開發測試工具（見第 6 節）。**不進產品** |
| `dist/` | 前端建置輸出（不進 git） |

### `src/`（前端）
| 資料夾 | 用途 | 重要檔案 |
|---|---|---|
| `main.ts` | **總接線**：初始化每個模組、把 hooks 接到編輯器、`ACTIONS`（功能 id → 執行）、「更多」選單、全域快捷鍵 | — |
| `app/` | 圖編輯器核心 | `graph-editor.ts`（核心：載入分頁、存檔、選取、編輯、連結、刪除、復原、畫布事件，最後把各模組合成 `GraphEditor`）、`editor/`（圖編輯器的功能模組，透過 `editor/core.ts` 的 `EditorCore` 共用圖、分頁資料、存檔與復原點，彼此不直接碰狀態：`pick.ts` 激活與多選、批量操作、移到…；`layout.ts` 區塊、固定全部、清除、AI 排版的排列、助手移動與上色；`docs.ts` 附件、出處、文件與知識庫節點、問答內容；`chat.ts` 對話整理與對話路徑；`suggest.ts` AI 建議連結；`draft-edit.ts` 邊答邊建圖的草稿；`assist.ts` 助手代操作、AI 自動處理的新增與連結、AI 內文；`nav.ts` 鍵盤導覽）、`history.ts`（每分頁 60 步快照）、`registry-ids.ts`（**功能 id 與設定分類 id 總表**）、`drafts.ts`（邊答邊建圖的草稿層）、`lock-flow.ts`（密碼鎖流程）、`file-nodes.ts`（文件／對話節點給 AI 看的文字）、`chat-nodes.ts`（建立對話節點） |
| `ai/` | 所有 AI 功能 | `client.ts`（唯一入口）、`prompts/`（提示詞，`pt()`；`zh-TW.ts` 是 key 的來源）、`params.ts`（各功能的 AI 參數與 `FEATURES`）、`evolve.ts`、`clue.ts`、`cluster.ts`、`qa.ts`、`chat.ts`、`assist.ts`、`suggest.ts`、`body.ts`、`boost.ts`／`boost-run.ts`（增強補齊：出題、回答、整合）、`graph-stream.ts`（@節點／@連結 標記的解析） |
| `auto/` | AI 自動處理 | `flows.ts`（**流程清單**：補齊內文、演化資料、線索推理）、`authorize.ts`（分頁授權） |
| `graph/` | 圖的資料結構與演算法（不碰畫面） | `model.ts`（記憶體中的圖）、`physics.ts`（力導向）、`clues.ts`（線索推理的評分）、`cluster-layout.ts`（AI 排版的各種排法）、`layout-prefs.ts`、`kmeans.ts`（AI 排版的向量分群）、`similar.ts`（向量連結：最像的鄰居、挑選節點對）、`mentions.ts`（內文參照）、`tiers.ts`（TOP5／15／25）、`zones.ts`、`pin-all.ts`、`free-cells.ts`（助手移動節點時找空格）、`navigate.ts`（方向鍵） |
| `canvas/` | 畫布 | `canvas-view.ts`（尺寸、視角、指標輸入、fitTo）、`camera.ts`（座標換算、fitBox）、`draw-graph.ts`（**畫節點、連線、標記、路徑、草稿、助手步驟的預覽（節點、連結、格子、區塊）**）、`draw-shapes.ts`、`label-atlas.ts`（縮放時名稱的貼圖）、`grid.ts`、`colors.ts` |
| `ui/` | 各視窗與面板 | 見下表 |
| `data/` | 前端資料入口 | `api.ts`（所有 invoke）、`types.ts`（欄位名稱和 data-format.md 一致） |
| `state/` | 設定與狀態 | `settings.ts`（`Settings` 介面與預設值）、`persist-settings.ts`（讀入時逐欄驗證）、`settings-file.ts`（設定檔匯出匯入）、`editor.ts`、`mode.ts` |
| `core/` | 共用常數與小工具 | `constants.ts`（GRID 44、ZONE 220…）、`node-label.ts`（N-01／C-01／D-01／T-01）、`store.ts`（小型狀態容器）、`pool.ts`（併發：同時最多幾個、閘門、寫入排隊）、`problem.ts`（問題解決：狀態、符號、有方向的關係、從節點長出去的選項；排版在 `graph/problem-layout.ts`、對話直接寫入在 `app/editor/live.ts`） |
| `doc/` | 文件轉知識網 | `pipeline.ts`、`read.ts`、`pdf.ts`、`text.ts`（編碼判斷）、`chat-graph.ts`（對話整理成節點） |
| `io/` | 匯入匯出 | `legacy.ts`（舊版 JSON）、`transfer-ui.ts`、`chat-import/`（對話搬家：ChatGPT、Claude、Gemini、貼上） |
| `i18n/` | 介面文字 | `zh-TW/`（**key 的來源**，分 base／panel／tools／admin）、`en/`（少 key 會編譯失敗）、`experimental.ts`（標「（實驗）」的功能清單） |
| `help/` | 說明 Q&A（**會打包**） | `qa.zh-TW.md`、`qa.en.md`、`index.ts`；`help.test.ts` 檢查功能 id 與兩語言一致 |
| `theme/` | 主題 | `themes.ts`（`cssVars`、`palette()`）、`apply.ts` |
| `styles/` | CSS | 依區塊分檔；`theme-light.css` 是淺色主題的覆寫 |

`src/ui/` 主要檔案：
| 檔案 | 畫面 |
|---|---|
| `shell.ts` | 整個畫面的 HTML 骨架（新增視窗時在這裡加 DOM） |
| `tabs.ts`、`tab-manager.ts`、`tab-rows.ts` | 分頁列、右鍵選單、「⋯」選單、分頁管理視窗 |
| `library.ts`、`library-rows.ts` | 檔案管理器：跨分頁列出節點、對話、附件（分類登記在 `library-rows.ts` 的 `CATS`），也是分頁管理、知識庫管理、匯入匯出的總入口；資料來自 Rust `library_list`（`store/library.rs`） |
| `node-panel.ts`、`panel.ts`、`index-list.ts`、`ai-zone.ts`（`ai-body.ts` 補齊內文、`ai-boost.ts` 增強補齊、`ai-ask.ts` 內文問答）、`preview-resize.ts` | 右側面板：節點檢視編輯、索引、節點的 AI 區、預覽框拖曳高度 |
| `overview.ts`、`overview-rows.ts` | 總覽（整頁節點清單、一鍵補齊） |
| `note-mode.ts`、`note-body.ts`、`tutor.ts` | 筆記模式：左邊目錄、中間 A4 書頁、右邊書僮（`tutor.ts`，提示詞在 `ai/tutor.ts`）與功能鍵（`KEYS` 清單）；反白工具列是 `SEL_ACTIONS` 清單；`note-body.ts` 是內文的 Markdown 顯示＋內文參照（側面板也用） |
| `qa-panel.ts`、`chat-panel.ts`、`chat-*.ts`、`draft-list.ts` | 問答、對話、草稿清單；`chat-viewer.ts` 是唯讀的「原始對話」視窗（對話節點、對話出處都打開它） |
| `assistant.ts`、`assist-ops.ts` | AI 助手與代操作（`OPS` 清單） |
| `auto-run.ts` | AI 自動處理的設定→進度→報告 |
| `cluster.ts` | AI 排版 |
| `vec-link.ts`、`node-vectors.ts` | 向量連結；節點的嵌入向量（向量分群、向量連結共用，記在記憶體） |
| `doc-import.ts`、`chat-import.ts`、`pdf-viewer.ts` | 文件分析、對話搬家、內建 PDF 檢視器 |
| `auto-files.ts` | 自動整理檔案：設定 → 進度 → 報告、排程（每 30 秒檢查）；拆解方式清單在 `src/doc/modes.ts`，設定與排程的純函式在 `src/organize/config.ts`，合成一個分頁是 `src/doc/build.ts` 的 `mergeImportFiles` |
| `settings-page.ts` 與 `*-settings.ts` | 設定頁（分類用 `registerSection` 登記） |
| `quick-bar.ts` | 工具列的自訂按鈕 |
| `pick-bar.ts` | 多選（右鍵框選）的批量工具列：上色、固定、激活、移到…、放進背包、刪除（動作在 `app/editor/pick.ts`） |
| `backpack.ts` | 背包：跨分頁暫存節點（只在記憶體）、放到目前分頁（Rust `store/carry.rs` 的 `nodes_carry`）、關閉程式前確認 |
| `ai-setup.ts` | AI 安裝引導的視窗（第一次啟動、「設定 → 環境」） |
| `kb-setup.ts` | 個人知識庫的嵌入模型引導（第一次啟用、「開始使用」的「設定引導」） |
| `pop-menu.ts`、`dialog.ts`、`toast.ts`、`markdown.ts`、`ai-ready.ts` | 共用元件（`ai-ready.ts`：還沒設定 AI 時的提示與「前往 AI 設定」按鈕） |
| `glyphs.ts` | 自己畫的線條圖示：程式與文字照樣寫 emoji，`startGlyphs`（main.ts 啟動時）在畫面上把登記過的 emoji 換成 SVG（`currentColor`，跟著主題變色；警告、禁止、激活用 `--am`／`--rd`／`--vi`）。不轉換：輸入框、下拉選單、筆記內文（`data-raw`）、滑鼠提示、畫布。新圖示在 `GLYPHS` 加一筆 |
| `sound.ts` | 音效：音色清單 `SOUNDS`，`sfx(id)` 只在使用者自己的操作時呼叫 |
| `kb.ts`、`kb-import.ts`、`kb-cite.ts`、`kb-settings.ts` | 個人知識庫（RAG）：寫入節點、背景建立索引的狀態；匯入檔案與資料夾、同步資料夾（`kbSync`）、管理視窗（`kb-manager.ts`；排除規則小幫手 `rules-ai.ts`，提示詞固定在 `ai/exclude-rules.ts`）（讀檔沿用 `src/doc/read.ts`）；問答／對話／AI 助手回答前查詢與回答下面的出處（`kb-cite.ts`，純函式在 `ai/kb-context.ts`）；設定頁「個人知識庫」 |

### `src-tauri/`（後端）
| 位置 | 用途 |
|---|---|
| `src/lib.rs` | 啟動流程（WebView2 檢查、開資料庫）、**所有 Tauri 指令的登記**（`generate_handler!`） |
| `src/commands.rs` | 前端指令的轉接；決定讀主資料庫或解鎖中分頁的記憶體資料庫 |
| `src/store/` | SQLite 讀寫：`tabs.rs`（含 `stats`）、`nodes.rs`、`relations.rs`、`attachments.rs`、`chats.rs`、`content.rs`（復原用整批替換）、`carry.rs`（背包：節點搬到或複製到其他分頁）、`duplicate.rs`、`transfer.rs`（匯出入）、`search.rs`、`library.rs`（檔案管理器的跨分頁清單）、`kb.rs`（個人知識庫：條目、切段、向量、搜尋）、`schema*.sql`（結構版本） |
| `src/kb_commands.rs` | 個人知識庫的指令（寫入、刪除、建立索引 `kb_index`、搜尋 `kb_query`；嵌入向量呼叫 `ai::embed`；選檔案／資料夾 `kb_pick_files`／`kb_pick_folder`〔代號沿用 `doc_commands::Picked`〕、`kb_add_file`、`kb_open_file`；同步資料夾 `kb_sync_scan`（排除規則 `excluded`）／`kb_sync_remove`；管理視窗 `kb_missing`／`kb_unimported`／`kb_reimport`／`kb_clear_vectors_for`；節點寫成檔案 `kb_write_node_file`；下載推薦的嵌入模型 `kb_pull_model`〔`ai::pull`〕） |
| `src/lock/` | 加密（argon2＋AES-GCM），解鎖中的分頁放在記憶體資料庫 |
| `src/ai/` | AI 請求（唯一呼叫 AI 的地方，含嵌入向量 `embed`）、`keys.rs`（認證管理員） |
| `src/usage.rs` | 用量統計（usage.json） |
| `src/startup.rs` | 啟動失敗的訊息框 |
| `src/setup.rs` | AI 安裝引導：偵測顯示卡記憶體與 Ollama（`setup_probe`）、建立模型的純文字版（`ai_text_variant`，執行 `ollama create`） |
| `src/i18n.rs` | Rust 的訊息語言（`tr!`、`trf!`） |
| `tauri.conf.json` | 視窗、CSP、打包設定 |
| `Cargo.toml` | 依賴 |
| `deny.toml`、`about.toml`、`licenses/` | 授權檢查與聲明 |
| `icons/` | 圖示 |

## 3. 清單登記（開發原則 6）：新增一項只加一筆

| 清單 | 位置 | 加什麼 |
|---|---|---|
| 功能 id | `src/app/registry-ids.ts` 的 `ACTION_IDS`，再到 `main.ts` 的 `ACTIONS` 登記（`Record<ActionId,…>`，少一個編譯失敗） | 自訂按鈕、AI 助手的功能按鈕、Q&A 都用這個 id |
| 危險功能 | `registry-ids.ts` 的 `DANGER_ACTIONS` | 助手建議時按下去要再確認 |
| 用到 AI 的功能 | `registry-ids.ts` 的 `AI_ACTIONS` | 「關閉 AI」時自訂按鈕、「更多」選單不顯示；畫面上的固定入口用 CSS `body.ai-off` 藏（`styles/hud.css`） |
| 設定分類 | `registry-ids.ts` 的 `SECTION_IDS`＋`registerSection` | — |
| AI 功能 | `src/ai/params.ts` 的 `FEATURES`、`src/ai/prompts/editable.ts`（開放修改的提示詞）、`src/ui/ai-usage.ts` 的 `FEATURE_KEYS` | 新 AI 功能要有自己的 id，參數與用量才分得開 |
| AI 自動處理流程 | `src/auto/flows.ts` 的 `FLOWS` | — |
| 自動整理檔案的拆解方式 | `src/doc/modes.ts` 的 `MODES` | 提示詞 `doc.mode.<id>.head／fields` |
| 助手的代操作 | `src/ui/assist-ops.ts` 的 `OPS`＋提示詞 `assist.ops`（中英） | — |
| 實驗中的功能 | `src/i18n/experimental.ts` | 介面自動加「（實驗）」 |
| 可調寬度的大視窗 | `src/state/settings.ts` 的 `DLGS` | — |
| 主題 | `src/theme/themes.ts` | — |
| 線條圖示 | `src/ui/glyphs.ts` 的 `GLYPHS` | emoji → 24×24 的 SVG 線條（不寫死顏色） |
| 音效 | `src/ui/sound.ts` 的 `SOUNDS` | 事件 → 頻率、長度、波形 |

## 4. 新增或修改一個功能的檢查表

1. 要改資料結構：**改之前**先在 `src-tauri/` 跑 `cargo test make_upgrade_fixture -- --ignored`，留下目前這一版的樣本知識庫（`src-tauri/test-fixtures/upgrade/vault-vN.db`＋`.json`，一起 commit）；升級測試（`store/upgrade_tests.rs`）會確認每一版的樣本都能升級到最新、資料不變。接著先改 `docs/data-format.md`，再改 `store/schema*.sql`、`store/*.rs`、`src/data/types.ts`
2. 介面文字用 `t()`（`zh-TW` 先加 key，`en` 一定要補）；提示詞用 `pt()`；Rust 訊息用 `tr!`
3. 顏色用主題變數（`--cy`、`rgba(var(--cy-rgb), …)`），畫布用 `palette()`；淺色主題需要時在 `theme-light.css` 補
4. 可以呼叫的功能：登記 id（第 3 節）；會改圖的功能，順便想想 AI 助手要不要能代做（`assist-ops.ts` 的 `OPS`＋提示詞 `assist.ops` 中英各一行），不然助手只會叫使用者自己手動做
5. **Q&A 中英兩份同一個 commit 更新**（原則 8），`help.test.ts` 會檢查
6. 寫測試（純函式抽出來好測：例如 `tab-rows.ts`、`cluster-layout.ts`、`clues.ts`）
7. 新套件先查授權（CONTRIBUTING.md），`npm run license:check`

## 5. 指令

| 指令 | 用途 |
|---|---|
| `npm run tauri dev` | 開發模式（前端熱更新；改 Rust 會自動重編） |
| `npx tsc --noEmit -p .` | 型別檢查 |
| `npm test` | 前端測試（vitest） |
| `cd src-tauri && cargo test --lib` | 後端測試 |
| `npm run license:check` | 授權檢查（需要 cargo-deny） |
| `npm run licenses` | 產生第三方授權聲明（需要 cargo-about） |
| `npm run e2e:build` | 建立端對端測試用的程式（開發版、畫面打包在裡面，輸出到 `src-tauri/target-e2e/`；改了程式碼要重建） |
| `npm run e2e` | 端對端測試（見第 7 節）；`npm run e2e -- 加密` 只跑名稱含「加密」的 |

## 6. 開發測試工具 `scripts/dev/`（不進產品）

用 WebView2 的偵錯埠（DevTools 協定）從外面操作執行中的程式，做實機測試與截圖。都用 Git Bash 執行。

| 檔案 | 用途 |
|---|---|
| `start.sh` | 以偵錯埠 9223 啟動 `tauri dev`，等到頁面載入完成（記錄寫在 `scripts/dev/tauri-dev.log`） |
| `stop.sh` | 關掉程式與開發伺服器 |
| `cdp.mjs` | `node cdp.mjs 9223 "<js>" …`：在程式裡執行 JS 並印出結果。特殊參數：`shot:檔名.png` 截圖、`drag:<回傳 [x1,y1,x2,y2] 的 js>` 真實拖曳、`setvar:名稱=檔案`、`key:paste`、`wait:毫秒` |
| `profile.mjs` | `node profile.mjs 9223 [秒數]`：錄一段 CPU 剖析，印出自身耗時最多的函式（找畫面卡頓的原因） |
| `mouse.mjs` | 真實滑鼠：`click x y 修飾鍵`、`rclick x y`、`drag x1 y1 x2 y2`、`rdrag x1 y1 x2 y2 修飾鍵`（右鍵拖曳）、`key Enter` |
| `dbl.mjs`、`move.mjs` | 真實雙擊、只移動滑鼠（測 hover） |

- 打包後的程式（例如 `src-tauri/target/release/neurovault.exe`）用環境變數 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9224` 啟動，同一套工具改用 9224（頁面網址是 `http://tauri.localhost`，工具都認得）
- 程式裡的後端指令：`window.__TAURI_INTERNALS__.invoke('tabs_list')` 這種寫法可以直接在 `cdp.mjs` 裡呼叫

### 實測時要注意
- **開發版和正式版共用同一份知識庫**（同一個資料夾）。測試前看一下有沒有真資料；測完手動刪掉測試分頁
- 測試用到 AI 時會寫進 `usage.json`：測完只扣掉自己那幾次（不要整個刪除，裡面可能有使用者自己的用量）
- 改過的設定（例如 AI 排版的 `settings.layout`）測完改回預設
- **截圖的像素是 CSS 像素 × 1.25**（devicePixelRatio 是 1.25 的螢幕）；`getBoundingClientRect()` 給的是 CSS 像素，滑鼠工具也用 CSS 像素
- 開發模式下改程式碼會熱更新、重新載入，**復原紀錄會清掉**、開著的對話框會關掉；測復原時不要同時改程式
- `*.log` 不進 git

## 7. 端對端測試 `scripts/e2e/`（不進產品）

啟動真正的程式（`npm run e2e:build` 建的開發版），用 DevTools 協定點畫面、呼叫指令，關掉或強制結束後重開，再直接讀資料庫檔檢查。

- **不碰使用者的知識庫**：每個劇本用自己的暫存資料夾，靠環境變數 `NEUROVAULT_TEST_DIR`（`src-tauri/src/paths.rs`，**只有開發版認得**，正式版不理會）把知識庫、設定、暫存都換過去；WebView2 的資料也放在那裡，所以使用者自己的程式開著也能跑
- 只有開發版有的指令：`e2e_export`（不經過存檔對話框直接回傳完整匯出）
- `lib.mjs`：`launch(dir)` 啟動並等畫面載入、`app.eval` / `invoke` / `key` / `click` / `cdp`、`close()`（送關閉訊息，等程式自己收尾）、`kill()`（強制結束，模擬當機）、`openDb(dir)`（Node 內建的 `node:sqlite` 直接讀資料庫檔）
- `scenarios.mjs`：存檔（打完字立刻關閉，重開還在）、強制結束（寫入中結束，`integrity_check` 通過、沒有寫一半的資料、重開能用）、加密（上鎖後資料夾裡所有檔案都找不到明文、重開後要密碼、錯的密碼解不開）、匯出匯入（另一個空的知識庫取代匯入後內容一致，加密分頁用備份的密碼還原）、加入加密分頁（兩組密碼、改用目前的密碼重新加密）、匯入加密備份的畫面流程、背包移動（右鍵框選 → 放進背包 → 換分頁放下 → 重開）
- `app.fakeCommand(cmd, value)`：讓某個後端指令直接回傳 value（用 DevTools 的 Fetch 攔截 `http://ipc.localhost/<指令>`），用在開檔對話框這類沒辦法自動操作的指令；`window.__TAURI_INTERNALS__.invoke` 是唯讀的，不能從 JS 換掉
- 測試用的密碼寫在 `lib.mjs` 的 `TEST_PW`，只用在暫存資料夾裡的測試知識庫
- 通過的劇本會刪掉暫存資料夾，失敗的留著並印出路徑
- 新的暫存資料夾會先寫好 `settings.json`（`aiSetupSeen`），不然第一次啟動的 AI 安裝引導會擋住畫布
