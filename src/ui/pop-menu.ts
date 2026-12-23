/**
 * 小型彈出選單：貼著按鈕開啟，可以用 ↑↓ 選擇、Enter 執行、Esc 或點外面關閉。
 * 用在「新增分頁」與工具列的「更多」，把不常用的功能收起來不佔空間。
 */
import { $ } from "./dom";

export interface MenuItem {
  icon: string;
  label: string;
  /** 右側的小字說明 */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  run(): void;
}

/** 分隔線（可以附標題） */
export type MenuEntry = MenuItem | { sep: string };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let items: MenuItem[] = [];
let cursor = 0;
let anchorEl: HTMLElement | null = null;

export function popMenuOpen(): boolean {
  return $("popMenu").classList.contains("show");
}

export function closePopMenu(): void {
  $("popMenu").classList.remove("show");
  anchorEl?.classList.remove("menu-on");
  anchorEl = null;
}

function paint() {
  $("popMenu")
    .querySelectorAll<HTMLElement>(".pm-item")
    .forEach((el) => el.classList.toggle("cur", Number(el.dataset.i) === cursor));
}

/** 在 anchor 旁邊開啟選單；再按一次同一個按鈕會關閉。place：選單往上或往下展開 */
export function openPopMenu(anchor: HTMLElement, entries: MenuEntry[], place: "up" | "down" = "down"): void {
  if (anchorEl === anchor && popMenuOpen()) return closePopMenu();
  closePopMenu();
  const box = fill(entries);
  anchorEl = anchor;
  anchor.classList.add("menu-on");
  // 依按鈕位置擺放，不超出視窗
  const r = anchor.getBoundingClientRect();
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
  box.style.top = `${place === "down" ? Math.min(window.innerHeight - h - 8, r.bottom + 6) : Math.max(8, r.top - h - 6)}px`;
}

/** 在滑鼠位置開啟選單（右鍵選單），不超出視窗。 */
export function openPopMenuAt(x: number, y: number, entries: MenuEntry[]): void {
  closePopMenu();
  const box = fill(entries);
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x + 2))}px`;
  box.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, y + 2))}px`;
}

/** 填入選單內容並顯示，游標放在第一個可以用的項目 */
function fill(entries: MenuEntry[]): HTMLElement {
  items = [];
  const html = entries
    .map((e) => {
      if ("sep" in e) return `<div class="pm-sep">${esc(e.sep)}</div>`;
      const i = items.push(e) - 1;
      return (
        `<button type="button" class="pm-item${e.danger ? " danger" : ""}" data-i="${i}"${e.disabled ? " disabled" : ""}>` +
        `<span class="pm-ic">${e.icon}</span><span class="pm-lb">${esc(e.label)}</span>${e.hint ? `<small>${esc(e.hint)}</small>` : ""}</button>`
      );
    })
    .join("");
  const box = $("popMenu");
  box.innerHTML = html;
  box.classList.add("show");
  cursor = items.findIndex((x) => !x.disabled);
  paint();
  return box;
}

function run(i: number) {
  const it = items[i];
  if (!it || it.disabled) return;
  closePopMenu();
  it.run();
}

export function initPopMenu(): void {
  const box = $("popMenu");
  box.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>(".pm-item");
    if (b) run(Number(b.dataset.i));
  });
  box.addEventListener("pointermove", (e) => {
    const b = (e.target as Element).closest<HTMLElement>(".pm-item");
    if (b && !b.hasAttribute("disabled")) {
      cursor = Number(b.dataset.i);
      paint();
    }
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (popMenuOpen() && !(e.target as Element).closest("#popMenu") && !anchorEl?.contains(e.target as Node)) closePopMenu();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (!popMenuOpen()) return;
      const step = (d: number) => {
        for (let k = 1; k <= items.length; k++) {
          const i = (cursor + d * k + items.length * 2) % items.length;
          if (!items[i].disabled) return void (cursor = i);
        }
      };
      if (e.key === "ArrowDown") step(1);
      else if (e.key === "ArrowUp") step(-1);
      else if (e.key === "Enter") run(cursor);
      else if (e.key === "Escape") closePopMenu();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
      paint();
    },
    true,
  );
}
