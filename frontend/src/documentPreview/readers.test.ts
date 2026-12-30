import { describe, expect, it } from "vitest";

import { cleanWordHtml } from "./cleanHtml";
import { readCsv } from "./csv";
import { decodeText, detectFile, mismatchNote } from "./detect";
import { MAX_ROWS } from "./table";
import { formatNumber, formatSheetDate, readWorkbook } from "./workbook";

const text = (value: string) => new TextEncoder().encode(value);
const bytes = (...values: (number | string)[]) =>
  new Uint8Array(values.flatMap((value) => (typeof value === "string" ? [...text(value)] : [value])));

/** An uncompressed zip. `claimedSize` fakes the unpacked size, as a zip bomb's listing would show. */
function zip(files: Record<string, string>, claimedSize?: number): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const listing: Uint8Array[] = [];
  let offset = 0;
  const header = (size: number, fields: [number, number, 2 | 4][]) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [at, value, width] of fields) {
      if (width === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
    }
    return new Uint8Array(view.buffer);
  };
  for (const [name, content] of Object.entries(files)) {
    const [label, data] = [text(name), text(content)];
    const size = data.length;
    const local = header(30, [[0, 0x04034b50, 4], [4, 20, 2], [18, size, 4], [22, size, 4], [26, label.length, 2]]);
    parts.push(local, label, data);
    listing.push(
      header(46, [
        [0, 0x02014b50, 4], [6, 20, 2], [20, size, 4], [24, claimedSize ?? size, 4],
        [28, label.length, 2], [42, offset, 4],
      ]),
      label,
    );
    offset += 30 + label.length + size;
  }
  const count = Object.keys(files).length;
  const listingSize = listing.reduce((total, part) => total + part.length, 0);
  const end = header(22, [[0, 0x06054b50, 4], [8, count, 2], [10, count, 2], [12, listingSize, 4], [16, offset, 4]]);
  return new Uint8Array([...parts, ...listing, end].flatMap((part) => [...part]));
}

const DOCX = { "[Content_Types].xml": "<Types/>", "word/document.xml": "<w/>" };
const XLSX = { "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>" };

describe("detecting the file type from its content", () => {
  it.each([
    ["scan.pdf", bytes("%PDF-1.7"), "pdf"],
    ["stray-bytes.pdf", bytes("\r\n\r\n%PDF-1.4"), "pdf"],
    ["id.jpg", bytes(0xff, 0xd8, 0xff, 0xe0), "image"],
    ["id.png", bytes(0x89, "PNG"), "image"],
    ["id.webp", bytes("RIFF", 0, 0, 0, 0, "WEBP"), "image"],
    ["letter.docx", zip(DOCX), "word"],
    ["rates.xlsx", zip(XLSX), "sheet"],
    ["people.csv", text("a,b\n1,2"), "csv"],
    ["notes.txt", text("hello"), "text"],
    ["voice.mp3", bytes("ID3", 4), "audio"],
    ["voice.wav", bytes("RIFF", 0, 0, 0, 0, "WAVE"), "audio"],
    ["clip.mp4", bytes(0, 0, 0, 24, "ftypisom"), "video"],
    ["clip.webm", bytes(0x1a, 0x45, 0xdf, 0xa3), "video"],
    ["old.doc", bytes(0xd0, 0xcf, 0x11, 0xe0), "none"],
    ["old.xls", bytes(0xd0, 0xcf, 0x11, 0xe0), "none"],
    ["photo.heic", bytes(0, 0, 0, 24, "ftypheic"), "none"],
    ["files.zip", zip({ "a.txt": "a" }), "none"],
    ["data.bin", bytes(0, 1, 2, 3, 0), "none"],
  ])("%s", (name, content, kind) => {
    const file = detectFile(content, name);
    expect(file.kind).toBe(kind);
    expect(mismatchNote(name, file)).toBeNull();
  });

  it("trusts the content over a wrong extension and says so", () => {
    const pdf = detectFile(bytes("%PDF-1.7"), "photo.jpg");
    expect(pdf.kind).toBe("pdf");
    expect(mismatchNote("photo.jpg", pdf)).toBe("The file name ends in .jpg, but this is a PDF.");
    expect(detectFile(zip(XLSX), "letter.docx").kind).toBe("sheet");
  });

  it.each([
    ["page.html", "<p>hi</p>"],
    ["notes.txt", "<!-- x -->\n<!DOCTYPE html><script>1</script>"],
    ["photo.png", '<?xml version="1.0"?><svg onload="x()"/>'],
    ["drawing.svg", "<g/>"],
  ])("only offers a download for active content in %s", (name, content) => {
    expect(detectFile(text(content), name).kind).toBe("none");
  });

  it("reports damaged files and zip bombs", () => {
    expect(() => detectFile(bytes("PK", 3, 4, 0, 0), "letter.docx")).toThrow(/damaged/);
    expect(() => detectFile(bytes(0, 1, 2, 0), "id.jpg")).toThrow(/damaged/);
    expect(() => detectFile(zip(XLSX, 100 * 1024 * 1024), "big.xlsx")).toThrow(/too large/);
  });

  it("reads UTF-8, UTF-16 and older Windows text", () => {
    expect(decodeText(text("é"))).toBe("é");
    expect(decodeText(bytes(0xff, 0xfe, 0xe9, 0x00))).toBe("é");
    expect(decodeText(bytes("caf", 0xe9))).toBe("café");
  });
});

describe("tables", () => {
  it("keeps quoted commas, line breaks, formulas and markup as plain text", () => {
    const [sheet] = readCsv('Name,Note\n"Person, Sample","Two\nlines"\n=1+1,<b>x</b>\n');
    expect(sheet.rows).toEqual([["Name", "Note"], ["Person, Sample", "Two\nlines"], ["=1+1", "<b>x</b>"]]);
    expect(sheet.cut).toBe(false);
  });

  it("limits very long files and says so", () => {
    const [sheet] = readCsv("a,b\n".repeat(MAX_ROWS + 10));
    expect(sheet.rows).toHaveLength(MAX_ROWS);
    expect(sheet.cut).toBe(true);
  });

  it.each([
    [50.5, '"$"#,##0.00', "$50.50"],
    [-1234.5, "$#,##0.00_);($#,##0.00)", "-$1,234.50"],
    [0.125, "0.0%", "12.5%"],
    [1234567, "#,##0", "1,234,567"],
    [0.1 + 0.2, "", "0.3"],
  ])("shows %s with format %s as %s", (value, code, shown) => {
    expect(formatNumber(value, code)).toBe(shown);
  });

  it("shows dates the USA way without moving the day", () => {
    expect(formatSheetDate(new Date("2027-01-05T00:00:00Z"))).toBe("01/05/2027");
    expect(formatSheetDate(new Date("2027-01-05T21:30:00Z"))).toBe("01/05/2027, 9:30 PM");
  });

  it("reads every sheet and the saved result of a formula", async () => {
    const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const sheet = (rows: string) => `<worksheet ${main}><sheetData>${rows}</sheetData></worksheet>`;
    const tables = await readWorkbook(
      zip({
        "[Content_Types].xml": "<Types/>",
        "xl/workbook.xml": `<workbook ${main} xmlns:r="${relation}"><sheets><sheet name="Pay" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relation}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${relation}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
        "xl/worksheets/sheet1.xml": sheet('<row r="1"><c r="A1"><v>40</v></c><c r="C1"><f>A1*2</f><v>80</v></c></row>'),
        "xl/worksheets/sheet2.xml": sheet('<row r="1"><c r="A1" t="inlineStr"><is><t>Hello</t></is></c></row>'),
      }).buffer,
    );
    expect(tables.map((table) => table.name)).toEqual(["Pay", "Notes"]);
    expect(tables[0].rows).toEqual([["40", "", "80"]]);
    expect(tables[1].rows).toEqual([["Hello"]]);
  });
});

describe("Word text", () => {
  const clean = (html: string) => {
    const box = document.createElement("div");
    box.append(cleanWordHtml(html));
    return box;
  };

  it("removes scripts, handlers, frames and unsafe links", () => {
    const box = clean(
      '<p onclick="x()">Hi <a href="javascript:x()">bad</a></p><script>x()</script><iframe src="https://a.example"></iframe><svg onload="x()"></svg><form><input></form>',
    );
    expect(box.innerHTML).toBe("<p>Hi bad</p>");
  });

  it("opens web links safely and loads no outside pictures", () => {
    const box = clean(
      '<a href="https://a.example">site</a><img src="https://a.example/track.png"><img src="data:image/svg+xml;base64,AAAA"><img src="data:image/png;base64,AAAA">',
    );
    expect(box.querySelector("a")).toHaveAttribute("rel", "noopener noreferrer");
    expect([...box.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
      "data:image/png;base64,AAAA",
    ]);
  });
});
