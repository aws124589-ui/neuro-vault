// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { colIndex, isDateFormat, parseXlsx, serialToDate, sheetText } from "./xlsx";

const enc = (s: string) => new TextEncoder().encode(s);
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const files = (sheets: Record<string, string>, extra: Record<string, string> = {}) => {
  const names = Object.keys(sheets);
  const out: Record<string, Uint8Array> = {
    "xl/workbook.xml": enc(
      `<workbook ${NS}><sheets>${names.map((n, i) => `<sheet name="${n.replace("!", "")}" sheetId="${i + 1}" r:id="rId${i + 1}"${n.endsWith("!") ? ' state="hidden"' : ""}/>`).join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": enc(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
    ),
  };
  names.forEach((n, i) => (out[`xl/worksheets/sheet${i + 1}.xml`] = enc(`<worksheet ${NS}><sheetData>${sheets[n]}</sheetData></worksheet>`)));
  for (const [k, v] of Object.entries(extra)) out[k] = enc(v);
  return out;
};

describe("Excel（xlsx）", () => {
  it("欄位字母、日期格式、日期序號", () => {
    expect([colIndex("A1"), colIndex("Z9"), colIndex("AA3")]).toEqual([0, 25, 26]);
    expect(isDateFormat("yyyy/mm/dd")).toBe(true);
    expect(isDateFormat('0.00"天"')).toBe(false);
    expect(isDateFormat("[Red]#,##0")).toBe(false);
    expect(serialToDate(45292)).toBe("2024-01-01");
    expect(serialToDate(45292.5)).toBe("2024-01-01 12:00");
  });

  it("共用文字、數字、布林、公式結果、空欄補齊；隱藏的工作表與空列略過", () => {
    const sheets = parseXlsx(
      files(
        {
          GPU: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"/><row r="3"><c r="A3" t="inlineStr"><is><t>草莓蛋糕六吋</t></is></c><c r="B3"><v>0.30000000000000004</v></c><c r="C3" t="b"><v>1</v></c><c r="D3" t="str"><f>A3</f><v>算好的</v></c></row>',
          "秘密!": '<row r="1"><c r="A1"><v>1</v></c></row>',
          日期: '<row r="1"><c r="A1" s="1"><v>45292</v></c><c r="B1" s="0"><v>45292</v></c></row>',
        },
        {
          "xl/sharedStrings.xml": `<sst ${NS}><si><t>型號</t></si><si><r><t>價</t></r><r><t>格</t></r></si></sst>`,
          "xl/styles.xml": `<styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
        },
      ),
    );
    expect(sheets.map((s) => [s.n, s.name])).toEqual([
      [1, "GPU"],
      [3, "日期"],
    ]);
    expect(sheetText(sheets[0])).toBe("型號 |  | 價格\n草莓蛋糕六吋 | 0.3 | TRUE | 算好的");
    expect(sheets[1].rows).toEqual([["2024-01-01", "45292"]]);
  });
});
