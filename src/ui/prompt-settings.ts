/**
 * 設定頁的「AI 提示詞」分類：依語言檢視與修改開放的提示詞（清單在 ai/prompts/editable.ts）。
 * 修改存在設定（settings.prompts，只存和預設不同的部分），並立即交給 setPromptOverrides 生效。
 */
import { type Lang, LANGS, lang, onLangChange, t } from "../i18n";
import { defaultPrompt, type PromptKey, setPromptOverrides } from "../ai/prompts";
import { EDITABLE, MAX_PROMPT, missingParams, paramsOf } from "../ai/prompts/editable";
import { settings } from "../state/settings";
import { ask } from "./dialog";
import { registerSection } from "./settings-page";
import { handleParamsChange, paramsHtml } from "./ai-params-panel";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const body = document.createElement("div");
body.className = "pr-wrap";
/** 正在編輯哪個語言的提示詞（預設跟著介面語言） */
let editLang: Lang = lang();
/** 目前的頁籤（EDITABLE 的群組 id） */
let group = EDITABLE[0].id;

const overrideOf = (l: Lang, k: PromptKey) => settings.get().prompts[l]?.[k];

function save(l: Lang, k: PromptKey, text: string | null) {
  const all = settings.get().prompts;
  const cur = { ...(all[l] ?? {}) };
  if (text == null || text === defaultPrompt(k, l)) delete cur[k];
  else cur[k] = text;
  settings.set({ prompts: { ...all, [l]: cur } });
}

function itemHtml(k: PromptKey, label: string, format: boolean) {
  const ov = overrideOf(editLang, k);
  const params = paramsOf(k, editLang);
  return (
    `<div class="pr-item${ov != null ? " mod" : ""}" data-key="${k}">` +
    `<div class="pr-top"><b>${esc(label)}</b><span class="pr-badge">${t("pr.modified")}</span>` +
    `<button type="button" class="st-btn pr-reset" data-reset>${t("pr.reset")}</button></div>` +
    (format ? `<p class="pr-warn">⚠ ${t("pr.format")}</p>` : "") +
    `<textarea spellcheck="false" maxlength="${MAX_PROMPT}">${esc(ov ?? defaultPrompt(k, editLang))}</textarea>` +
    (params.length ? `<small class="pr-params">${t("pr.params", { list: params.join(" ") })}</small>` : "") +
    `<small class="pr-err" hidden></small></div>`
  );
}

function render() {
  const opts = LANGS.map((l) => `<option value="${l.id}"${l.id === editLang ? " selected" : ""}>${l.name}</option>`).join("");
  body.innerHTML =
    `<label class="st-field"><span><b>${t("pr.lang")}</b><small>${t("pr.lang.desc")}</small></span><select data-pr-lang>${opts}</select></label>` +
    `<div class="th-acts"><button type="button" class="st-btn" data-reset-all>${t("pr.resetAll")}</button></div>` +
    `<div class="pr-tabs" role="tablist">${EDITABLE.map((g) => `<button type="button" role="tab" data-group="${g.id}"${g.id === group ? ' class="on"' : ""}>${t(g.label)}<i class="pr-dot"${modified(g.id) ? "" : " hidden"}></i></button>`).join("")}</div>` +
    (current().feature ? paramsHtml(current().feature!) : current().usedBy ? `<p class="st-desc pr-used">${t(current().usedBy!)}</p>` : "") +
    `<h3 class="th-h">${t("pr.prompts")}</h3>` +
    `<div class="pr-items">${current().items.map((i) => itemHtml(i.key, t(i.label), !!i.format)).join("")}</div>`;
}

const current = () => EDITABLE.find((g) => g.id === group) ?? EDITABLE[0];
/** 頁籤有改過：提示詞改過，或開啟了 AI 參數 */
const modified = (id: string) => {
  const g = EDITABLE.find((x) => x.id === id)!;
  const params = g.feature ? Object.values(settings.get().aiParams[g.feature] ?? {}).some((p) => p?.on) : false;
  return params || g.items.some((i) => overrideOf(editLang, i.key) != null);
};

/** 頁籤上「已修改」的小點 */
function refreshDots() {
  for (const b of body.querySelectorAll<HTMLElement>("[data-group]")) b.querySelector<HTMLElement>(".pr-dot")!.hidden = !modified(b.dataset.group!);
}

const timers = new Map<string, number>();

function onInput(item: HTMLElement, ta: HTMLTextAreaElement) {
  const k = item.dataset.key as PromptKey;
  const l = editLang;
  const err = item.querySelector<HTMLElement>(".pr-err")!;
  clearTimeout(timers.get(k));
  timers.set(
    k,
    window.setTimeout(() => {
      const text = ta.value;
      const miss = text.trim() ? missingParams(k, l, text) : [];
      if (miss.length) {
        err.textContent = t("pr.missing", { list: miss.join(" ") });
        err.hidden = false;
        return;
      }
      err.hidden = true;
      // 清空等於還原預設
      save(l, k, text.trim() ? text : null);
      item.classList.toggle("mod", overrideOf(l, k) != null);
      refreshDots();
    }, 400),
  );
}

export function initPromptSettings(): void {
  const apply = () => setPromptOverrides(settings.get().prompts);
  apply();
  settings.subscribe(apply);

  body.addEventListener("input", (e) => {
    const ta = e.target as HTMLTextAreaElement;
    const item = ta.closest<HTMLElement>(".pr-item");
    if (item && ta.tagName === "TEXTAREA") onInput(item, ta);
  });
  body.addEventListener("change", (e) => {
    if (handleParamsChange(e)) return refreshDots();
    const el = e.target as HTMLSelectElement;
    if ("prLang" in el.dataset) {
      editLang = el.value as Lang;
      render();
    }
  });
  body.addEventListener("click", async (e) => {
    const el = e.target as Element;
    const item = el.closest<HTMLElement>(".pr-item");
    if (item && el.closest("[data-reset]")) {
      const k = item.dataset.key as PromptKey;
      clearTimeout(timers.get(k));
      save(editLang, k, null);
      item.querySelector("textarea")!.value = defaultPrompt(k, editLang);
      item.querySelector<HTMLElement>(".pr-err")!.hidden = true;
      item.classList.remove("mod");
      refreshDots();
    } else if (el.closest("[data-group]")) {
      group = el.closest<HTMLElement>("[data-group]")!.dataset.group!;
      render();
    } else if (el.closest("[data-reset-all]")) {
      const name = LANGS.find((l) => l.id === editLang)!.name;
      if (!(await ask({ title: t("pr.resetAll.title"), msg: t("pr.resetAll.msg", { lang: name }), ok: t("pr.resetAll"), danger: true }))) return;
      settings.set({ prompts: { ...settings.get().prompts, [editLang]: {} } });
      render();
    }
  });

  registerSection({
    id: "prompts",
    order: 55,
    icon: "📝",
    label: "set.sec.prompts",
    desc: "set.sec.prompts.desc",
    body,
    onShow() {
      render();
    },
  });
  onLangChange((l) => {
    editLang = l;
    render();
  });
}
