/**
 * 繁體中文（預設語言，也是所有字串 key 的來源）。依功能分檔；新增一個分檔要在這裡和 en/index.ts 各加一行。
 * 新增文字時先加在分檔裡，再到 en/ 的同名檔補英文（少了會無法編譯）。{name} 是參數。
 */
import { base } from "./base";
import { panel } from "./panel";
import { tools } from "./tools";
import { admin } from "./admin";

export const zhTW = { ...base, ...panel, ...tools, ...admin };
