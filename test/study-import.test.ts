import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { pdfPageBlocks, cueBlocks, docxBlocks, htmlBlocks, htmlTitle, hwpxBlocks, importFile, kindOfFile, openZip, parseCues, pptxBlocks, textBlocks, xlsxBlocks } from "../src/study/import.ts";
import { buildSourceNote, parseSource } from "../src/study/model.ts";

/** A zip with each file stored (method 0) or deflated (method 8). */
function makeZip(files: Record<string, string>, deflate = true): Uint8Array {
	const enc = new TextEncoder();
	const parts: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	for (const [name, text] of Object.entries(files)) {
		const nameB = enc.encode(name);
		const raw = enc.encode(text);
		const data = deflate ? deflateRawSync(raw) : raw;
		const method = deflate ? 8 : 0;
		const local = new Uint8Array(30 + nameB.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(8, method, true);
		lv.setUint32(18, data.length, true);
		lv.setUint32(22, raw.length, true);
		lv.setUint16(26, nameB.length, true);
		local.set(nameB, 30);
		const cen = new Uint8Array(46 + nameB.length);
		const cv = new DataView(cen.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(10, method, true);
		cv.setUint32(20, data.length, true);
		cv.setUint32(24, raw.length, true);
		cv.setUint16(28, nameB.length, true);
		cv.setUint32(42, offset, true);
		cen.set(nameB, 46);
		parts.push(local, data);
		central.push(cen);
		offset += local.length + data.length;
	}
	const cdSize = central.reduce((n, c) => n + c.length, 0);
	const end = new Uint8Array(22);
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, central.length, true);
	ev.setUint16(10, central.length, true);
	ev.setUint32(12, cdSize, true);
	ev.setUint32(16, offset, true);
	const all = [...parts, ...central, end];
	const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of all) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

test("zip: deflated and stored entries, Korean names", async () => {
	for (const deflate of [true, false]) {
		const z = openZip(makeZip({ "a/b.xml": "<x>안녕</x>", "한글.txt": "ok" }, deflate));
		assert.deepEqual(z.names, ["a/b.xml", "한글.txt"]);
		assert.equal(await z.read("a/b.xml"), "<x>안녕</x>");
		assert.equal(await z.read("없음"), null);
	}
	assert.throws(() => openZip(new Uint8Array(10)), /zip/);
});

test("docx: paragraphs and table rows in order", async () => {
	const xml = `<w:document><w:body>
<w:p><w:r><w:t>제목입니다</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">본문 </w:t></w:r><w:r><w:t>&amp; 이어서</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>끝</w:t></w:r></w:p>
<w:p></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>구분</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>값</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>가</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:t>마지막</w:t></w:r></w:p></w:body></w:document>`;
	const b = docxBlocks(xml);
	assert.deepEqual(b.map((x) => x.text), ["제목입니다", "본문 & 이어서 끝", "구분 | 값", "가 | 1 2", "마지막"]);
	assert.deepEqual(b.map((x) => x.id), ["c1", "c2", "c3", "c4", "c5"]);
});

test("pptx: slides in numeric order with speaker notes", async () => {
	const slide = (t: string[]) => `<p:sld>${t.map((x) => `<a:p><a:r><a:t>${x}</a:t></a:r></a:p>`).join("")}</p:sld>`;
	const zip = openZip(
		makeZip({
			"ppt/slides/slide10.xml": slide(["열번째"]),
			"ppt/slides/slide2.xml": slide(["두번째 제목", "항목 하나"]),
			"ppt/slides/_rels/slide2.xml.rels": `<Relationships><Relationship Id="r1" Type="x/notesSlide" Target="../notesSlides/notesSlide2.xml"/></Relationships>`,
			"ppt/notesSlides/notesSlide2.xml": slide(["발표자는 여기서 천천히", "2"]),
		}),
	);
	const b = await pptxBlocks(zip);
	assert.deepEqual(b.map((x) => [x.id, x.label, x.text]), [
		["s2-1", "s.2", "두번째 제목"],
		["s2-2", "s.2", "항목 하나"],
		["s2-n1", "s.2 노트", "발표자는 여기서 천천히"],
		["s10-1", "s.10", "열번째"],
	]);
});

test("xlsx: shared strings, inline strings, empty cells, sheet names", async () => {
	const zip = openZip(
		makeZip({
			"xl/workbook.xml": `<workbook><sheets><sheet name="예산" sheetId="1" r:id="rId1"/><sheet name="Sheet2" sheetId="2" r:id="rId2"/></sheets></workbook>`,
			"xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`,
			"xl/sharedStrings.xml": `<sst><si><t>항목</t></si><si><t>금액</t></si><si><r><t>출장</t></r><r><t>비</t></r></si></sst>`,
			"xl/worksheets/sheet1.xml": `<worksheet><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
<row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>150000</v></c></row>
<row r="3"><c r="A3"/></row></sheetData></worksheet>`,
			"xl/worksheets/sheet2.xml": `<worksheet><sheetData><row r="5"><c r="A5" t="inlineStr"><is><t>인라인</t></is></c><c r="B5" t="b"><v>1</v></c></row></sheetData></worksheet>`,
		}),
	);
	const notes: string[] = [];
	const b = await xlsxBlocks(zip, notes);
	assert.deepEqual(b.map((x) => [x.id, x.label, x.text]), [
		["x1-1", "예산!1행", "항목 | 금액"],
		["x1-2", "예산!2행", "출장비 |  | 150000"],
		["x2-5", "Sheet2!5행", "인라인 | TRUE"],
	]);
	assert.deepEqual(notes, []);
});

test("hwpx: paragraphs, tables inside runs, 제N조 labels", async () => {
	const p = (t: string) => `<hp:p id="1"><hp:run><hp:t>${t}</hp:t></hp:run></hp:p>`;
	const table = `<hp:p id="9"><hp:run><hp:tbl><hp:tr><hp:tc>${p("구분")}</hp:tc><hp:tc>${p("내용")}</hp:tc></hp:tr><hp:tr><hp:tc>${p("가")}</hp:tc><hp:tc>${p("하나")}${p("둘")}</hp:tc></hp:tr></hp:tbl></hp:run></hp:p>`;
	const xml = `<hs:sec>${p("총칙")}${p("제1조(목적) 이 지침은")}${p("② 두번째 항<hp:tab/>끝")}${p("제2조(정의)")}${table}<hp:p id="3"><hp:run><hp:t>맺음</hp:t></hp:run></hp:p></hs:sec>`;
	const b = hwpxBlocks([xml]);
	assert.deepEqual(b.map((x) => [x.label, x.text]), [
		["¶1", "총칙"],
		["제1조", "제1조(목적) 이 지침은"],
		["제1조", "② 두번째 항 끝"],
		["제2조", "제2조(정의)"],
		["제2조", "구분 | 내용"],
		["제2조", "가 | 하나 둘"],
		["제2조", "맺음"],
	]);
});

test("subtitles: webvtt and srt become one block per minute", () => {
	const vtt = `WEBVTT

00:00:11.356 --> 00:00:13.876 align:center line:81%
Good morning everyone.

00:00:16.196 --> 00:00:18.316
<v Matt>Matt, good morning.</v>

00:01:05.000 --> 00:01:08.000
Second minute.

00:01:05.000 --> 00:01:08.000
Second minute.
`;
	const cues = parseCues(vtt);
	assert.equal(cues.length, 3);
	const b = cueBlocks(cues);
	assert.deepEqual(b.map((x) => [x.id, x.label, x.text]), [["t-11", "00:11", "Good morning everyone. Matt, good morning."], ["t-65", "01:05", "Second minute."]]);
	const srt = `1\n00:00:01,500 --> 00:00:03,000\nHello\n\n2\n01:01:01,000 --> 01:01:02,000\nLate`;
	assert.deepEqual(cueBlocks(parseCues(srt)).map((x) => [x.id, x.label]), [["t-1", "00:01"], ["t-3661", "1:01:01"]]);
});

test("html: main text only, entities decoded, scripts and nav dropped", () => {
	const html = `<html><head><title>글 &amp; 제목</title><script>var a=1;</script></head><body><nav><p>메뉴</p></nav><main><h1>큰 제목</h1><p>첫 문단입니다. <b>강조</b><br>줄바꿈</p><ul><li>하나</li><li>둘째</li></ul><table><tr><td>a</td><td>b</td></tr></table></main><footer><p>저작권</p></footer></body></html>`;
	assert.equal(htmlTitle(html), "글 & 제목");
	assert.deepEqual(htmlBlocks(html).map((b) => b.text), ["큰 제목", "첫 문단입니다. 강조 줄바꿈", "하나", "둘째", "a | b"]);
});

test("text and markdown", () => {
	assert.deepEqual(textBlocks("첫 줄\n이어서\n\n둘째 문단", false).map((b) => b.text), ["첫 줄 이어서", "둘째 문단"]);
	assert.deepEqual(textBlocks("---\ntitle: x\n---\n# 제목\n- 항목 하나\n- 항목 둘\n\n본문", true).map((b) => b.text), ["제목", "항목 하나", "항목 둘", "본문"]);
});

test("importFile by extension, and the files it refuses", async () => {
	assert.equal(kindOfFile("a.HWPX"), "hwpx");
	assert.equal(kindOfFile("a.exe"), null);
	const vtt = new TextEncoder().encode("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi").buffer as ArrayBuffer;
	const r = await importFile("talk.vtt", vtt);
	assert.equal(r.kind, "video");
	assert.equal(r.title, "talk");
	assert.equal(r.blocks.length, 1);
	await assert.rejects(importFile("old.hwp", new ArrayBuffer(4)), /HWPX/);
	await assert.rejects(importFile("x.exe", new ArrayBuffer(4)), /지원하지/);
	const img = await importFile("p.png", new ArrayBuffer(4));
	assert.equal(img.check, true);
	const empty = await importFile("e.txt", new TextEncoder().encode("   ").buffer as ArrayBuffer);
	assert.equal(empty.check, true);
	assert.match(empty.notes[0], /글자가 없어요/);
});

test("an imported docx becomes a readable source note", async () => {
	const xml = `<w:document><w:body><w:p><w:r><w:t>첫 문단 == 위험한 ** 표시</w:t></w:r></w:p></w:body></w:document>`;
	const zip = makeZip({ "word/document.xml": xml });
	const r = await importFile("보고서.docx", zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
	const note = buildSourceNote({ id: "S-0003", title: r.title, kind: r.kind, origin: "원본/보고서.docx", captured: "2026-12-03", raw: r.blocks });
	const n = parseSource(note);
	assert.equal(n.raw.length, 1);
	assert.equal(n.raw[0].md, "첫 문단 = = 위험한 * * 표시");
});

test("pdf page: lines by y, spaces by x gap, paragraphs where the gap grows", () => {
	const it = (str: string, x: number, y: number, width = str.length * 6) => ({ str, x, y, width });
	const items = [
		it("둘째 문단", 50, 600),
		it("첫 줄입니다.", 50, 700),
		it("두 번째", 50, 686),
		it("줄 이어서", 120, 686),
		it("마지막 줄", 50, 672),
		it("\u200b", 0, 10),
	];
	const b = pdfPageBlocks(3, items);
	assert.deepEqual(b.map((x) => [x.id, x.label, x.text]), [["p3-1", "p.3", "첫 줄입니다. 두 번째 줄 이어서 마지막 줄"], ["p3-2", "p.3", "둘째 문단"]]);
	assert.deepEqual(pdfPageBlocks(1, []), []);
});
