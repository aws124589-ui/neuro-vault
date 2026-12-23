/**
 * 點一下就地改數字（例如知識庫段數、激活延伸的層數）：按鈕換成數字框，Enter 或離開時存，Esc 取消。
 * 改的過程中呼叫端不要重畫那一區（用 `.sc-kin` 判斷），否則輸入框會被換掉。
 */
export function editInlineNumber(btn: HTMLElement, o: { min: number; max: number; value: number; save(v: number): void; done(): void }): void {
  const inp = document.createElement("input");
  inp.type = "number";
  inp.className = "sc-kin";
  inp.min = String(o.min);
  inp.max = String(o.max);
  inp.value = String(o.value);
  btn.replaceWith(inp);
  inp.focus();
  inp.select();
  let finished = false;
  const finish = (save: boolean) => {
    if (finished) return;
    finished = true;
    const v = Math.round(Number(inp.value));
    inp.remove();
    if (save && Number.isFinite(v)) o.save(Math.min(o.max, Math.max(o.min, v)));
    o.done();
  };
  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  inp.addEventListener("blur", () => finish(true));
}
