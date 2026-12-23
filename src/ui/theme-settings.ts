/**
 * 設定頁的「主題」分類：選內建或自訂主題，建立、編輯、刪除自訂主題。
 * 改動直接寫進設定（settings.theme / settings.customThemes），畫面由 theme/apply.ts 即時套用。
 */
import { type Key, onLangChange, t } from "../i18n";
import { settings } from "../state/settings";
import { currentTheme } from "../theme/apply";
import { isHex } from "../theme/color";
import { BUILTIN, COLOR_KEYS, type CustomTheme, MAX_CUSTOM, type ThemeBase, type ThemeColors } from "../theme/themes";
import { ask } from "./dialog";
import { registerSection } from "./settings-page";
import { toast } from "./toast";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const body = document.createElement("div");
body.className = "th-wrap";

function card(id: string, name: string, base: ThemeBase, c: ThemeColors, on: boolean) {
  const sw = [c.accent, c.accent2, c.link, c.gold, c.ai].map((x) => `<i style="background:${x}"></i>`).join("");
  return (
    `<button type="button" class="th-card${on ? " on" : ""}" data-theme="${esc(id)}" style="--th-bg:${c.bg};--th-ink:${c.text};--th-ac:${c.accent}">` +
    `<span class="th-sw">${sw}</span><b>${esc(name)}</b><small>${t(base === "light" ? "theme.base.light" : "theme.base.dark")}</small></button>`
  );
}

function editor(ct: CustomTheme) {
  const colors = COLOR_KEYS.map(
    (k) =>
      `<label class="st-field"><span><b>${t(`theme.c.${k}` as Key)}</b><small>${t(`theme.c.${k}.desc` as Key)}</small></span>` +
      `<code class="th-hex">${ct.colors[k]}</code><input type="color" data-color="${k}" value="${ct.colors[k]}"></label>`,
  ).join("");
  return (
    `<h3 class="th-h">${t("theme.edit")}</h3>` +
    `<label class="st-field"><span><b>${t("theme.name")}</b></span><input type="text" class="th-name" data-name maxlength="24" value="${esc(ct.name)}"></label>` +
    `<label class="st-field"><span><b>${t("theme.base")}</b><small>${t("theme.base.desc")}</small></span>` +
    `<select data-base><option value="dark"${ct.base === "dark" ? " selected" : ""}>${t("theme.base.dark")}</option><option value="light"${ct.base === "light" ? " selected" : ""}>${t("theme.base.light")}</option></select></label>` +
    colors +
    `<div class="th-acts"><button type="button" class="st-btn danger" data-del>${t("theme.del")}</button></div>`
  );
}

function render() {
  const s = settings.get();
  const cur = currentTheme().id;
  const custom = s.customThemes.find((c) => c.id === cur);
  body.innerHTML =
    `<h3 class="th-h">${t("theme.builtin")}</h3><div class="th-grid">${BUILTIN.map((b) => card(b.id, t(b.name), b.base, b.colors, b.id === cur)).join("")}</div>` +
    `<h3 class="th-h">${t("theme.custom")}</h3>` +
    (s.customThemes.length
      ? `<div class="th-grid">${s.customThemes.map((c) => card(c.id, c.name, c.base, c.colors, c.id === cur)).join("")}</div>`
      : `<p class="st-desc">${t("theme.custom.empty")}</p>`) +
    `<div class="th-acts"><button type="button" class="st-btn" data-new>${t("theme.new")}</button></div>` +
    (custom ? editor(custom) : `<p class="st-desc">${t("theme.builtinHint")}</p>`);
}

/** 改目前的自訂主題（不重畫整個區塊，避免打字或拖曳色盤時失去焦點） */
function updateCustom(id: string, patch: Partial<CustomTheme>) {
  const list = settings.get().customThemes.map((c) => (c.id === id ? { ...c, ...patch } : c));
  settings.set({ customThemes: list });
}

function createFromCurrent() {
  const s = settings.get();
  if (s.customThemes.length >= MAX_CUSTOM) return toast(t("theme.max", { n: MAX_CUSTOM }));
  const th = currentTheme();
  const src = s.customThemes.find((c) => c.id === th.id);
  const name = src ? src.name : t(BUILTIN.find((b) => b.id === th.id)?.name ?? "theme.neon");
  const ct: CustomTheme = {
    id: `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: t("theme.newName", { name }).slice(0, 24),
    base: th.base,
    colors: { ...th.colors },
  };
  settings.set({ customThemes: [...s.customThemes, ct], theme: ct.id });
  render();
}

async function removeCurrent() {
  const s = settings.get();
  const ct = s.customThemes.find((c) => c.id === s.theme);
  if (!ct) return;
  const ok = await ask({ title: t("theme.del.title"), msg: t("theme.del.msg", { name: ct.name }), ok: t("theme.del"), danger: true });
  if (!ok) return;
  // 刪掉後回到同樣深淺的內建主題
  settings.set({ customThemes: s.customThemes.filter((c) => c.id !== ct.id), theme: ct.base === "light" ? "office" : "neon" });
  render();
}

export function initThemeSettings(): void {
  body.addEventListener("click", (e) => {
    const el = e.target as Element;
    const pick = el.closest<HTMLElement>("[data-theme]")?.dataset.theme;
    if (pick) {
      settings.set({ theme: pick });
      render();
    } else if (el.closest("[data-new]")) createFromCurrent();
    else if (el.closest("[data-del]")) void removeCurrent();
  });
  body.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    const id = settings.get().theme;
    const key = el.dataset.color as keyof ThemeColors | undefined;
    if (key && isHex(el.value)) {
      const ct = settings.get().customThemes.find((c) => c.id === id);
      if (!ct) return;
      updateCustom(id, { colors: { ...ct.colors, [key]: el.value.toLowerCase() } });
      const hex = el.parentElement?.querySelector(".th-hex");
      if (hex) hex.textContent = el.value.toLowerCase();
      const cardEl = body.querySelector<HTMLElement>(`.th-card[data-theme="${id}"]`);
      if (cardEl) refreshCard(cardEl, id);
    } else if ("name" in el.dataset && el.value.trim()) {
      updateCustom(id, { name: el.value.trim().slice(0, 24) });
      const b = body.querySelector(`.th-card[data-theme="${id}"] b`);
      if (b) b.textContent = el.value.trim().slice(0, 24);
    }
  });
  body.addEventListener("change", (e) => {
    const el = e.target as HTMLSelectElement;
    if ("base" in el.dataset) {
      const id = settings.get().theme;
      const ct = settings.get().customThemes.find((c) => c.id === id);
      if (!ct) return;
      const base: ThemeBase = el.value === "light" ? "light" : "dark";
      // 換風格時文字與背景改用該風格的預設值，否則深底深字會看不見
      const ref = BUILTIN.find((b) => b.id === (base === "light" ? "office" : "neon"))!.colors;
      updateCustom(id, { base, colors: { ...ct.colors, text: ref.text, dim: ref.dim, bg: ref.bg } });
      render();
    }
  });
  registerSection({ id: "theme", order: 15, icon: "🖌", label: "set.sec.theme", desc: "set.sec.theme.desc", body, onShow: render });
  onLangChange(render);
}

function refreshCard(el: HTMLElement, id: string) {
  const ct = settings.get().customThemes.find((c) => c.id === id);
  if (!ct) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = card(ct.id, ct.name, ct.base, ct.colors, true);
  el.replaceWith(tmp.firstElementChild!);
}
