/** English: one file per part, mirroring zh-TW/ (each part is type-checked against its Chinese source). */
import { base } from "./base";
import { panel } from "./panel";
import { tools } from "./tools";
import { admin } from "./admin";

export const en = { ...base, ...panel, ...tools, ...admin };
