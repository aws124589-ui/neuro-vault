import { createStore } from "../core/store";

/** 操作模式：瀏覽／編輯／連結／激活 */
export type Mode = "view" | "edit" | "link" | "activate";

export const modeState = createStore<{ mode: Mode }>({ mode: "view" });
