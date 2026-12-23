import { $ } from "./dom";

const pad2 = (n: number) => String(n).padStart(2, "0");
/** 數量：100 以下直接顯示（補成兩位數），以上只留最高位、其餘補 0 加「+」（863 → 800+、2,672 → 2000+）；精確數字放在滑鼠提示 */
export function fmtCount(n: number): string {
  if (n < 100) return pad2(n);
  const unit = 10 ** Math.floor(Math.log10(n));
  return `${Math.floor(n / unit) * unit}+`;
}

/** 頂部 HUD：時鐘與節點／連結數量。 */
export function initHud(): void {
  const clock = $("clock");
  const tick = () => {
    const d = new Date();
    clock.textContent = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  };
  tick();
  setInterval(tick, 1000);
}

export function setStats(nodes: number, links: number): void {
  $("statNodes").textContent = fmtCount(nodes);
  $("statLinks").textContent = fmtCount(links);
  $("statNodes").title = nodes.toLocaleString();
  $("statLinks").title = links.toLocaleString();
  $("empty").style.visibility = nodes ? "hidden" : "visible";
}
