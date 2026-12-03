import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSummaryMarkdown } from "../src/study/summary.ts";
import { activeNode, allItems, anchorOrder, appendToSection, buildSourceNote, parseMap, parseSource, replaceSection } from "../src/study/model.ts";

const RAW = new Set(["t-5", "t-65"]);
const LABELS = new Map([["t-5", "00:05"], ["t-65", "01:05"]]);

test("summary markdown: paragraphs by default, bullets on request, ids, chips, dropped refs, no markup injection", () => {
	const { md, dropped, items, sections } = buildSummaryMarkdown(RAW, LABELS, {
		tldr: "첫 문단 ==요약==.\n둘째 문단.",
		sections: [
			{ title: "도입", range: "00:05 ~ 01:00", items: [{ text: "**핵심 주장.** 첫 문단 [[링크]]", refs: ["t-5", "^t-5", "t-999"] }, { text: "  ", refs: [] }, { text: "조건 하나", kind: "li", refs: ["t-5"] }, { text: "그 아래", kind: "li2" }] },
			{ title: "본론", items: [{ text: "둘째 ^zz", refs: ["t-65"] }] },
		],
	});
	assert.equal(dropped, 1);
	assert.equal(items, 4);
	assert.equal(sections, 2);
	assert.equal(
		md,
		[
			"> **핵심 요약** 첫 문단 = =요약= =.",
			">",
			"> 둘째 문단.",
			"",
			"### 1. 도입 · 00:05 ~ 01:00 ^g1",
			"**핵심 주장.** 첫 문단 링크 [[#^t-5|00:05]] ^i1",
			"",
			"- 조건 하나 [[#^t-5|00:05]] ^i2",
			"  - 그 아래 ^i3",
			"",
			"### 2. 본론 ^g2",
			"둘째 [[#^t-65|01:05]] ^i4",
		].join("\n"),
	);
});

test("a written report reads back: paragraphs are items without a bullet, the tldr keeps its paragraphs", () => {
	const text = buildSourceNote({ id: "S-0001", title: "강연", kind: "video", origin: "x.vtt", captured: "2026-12-03", raw: [{ id: "t-5", label: "00:05", text: "Hello" }, { id: "t-65", label: "01:05", text: "World" }] });
	const { md } = buildSummaryMarkdown(RAW, LABELS, {
		tldr: "스토리 첫째.\n스토리 둘째.",
		sections: [{ title: "도입", items: [{ text: "인사 문단", refs: ["t-5"] }, { text: "목록", kind: "li", refs: ["t-5"] }] }, { title: "본론", items: [{ text: "세계 문단", refs: ["t-65"] }, { text: "또 하나", refs: ["t-65"] }] }],
	});
	const n = parseSource(replaceSection(text, "정리본", md));
	assert.equal(n.tldr, "**핵심 요약** 스토리 첫째.\n\n스토리 둘째.");
	assert.deepEqual(n.sections.map((s) => [s.id, s.title, s.items.length]), [["g1", "도입", 2], ["g2", "본론", 2]]);
	assert.deepEqual(allItems(n).map((i) => [i.id, i.bullet, i.refs[0]?.id]), [["i1", false, "t-5"], ["i2", true, "t-5"], ["i3", false, "t-65"], ["i4", false, "t-65"]]);
	const map = parseMap("# 지도\n\n- 묶음\n  - [[강연#^g1|도입]]\n  - [[강연#^g2|본론]]\n");
	assert.equal(activeNode(map.nodes, "강연", ["i4", "g2"], anchorOrder(n))!.node.title, "본론");
});

test("adding sections keeps the numbering going", () => {
	const text = buildSourceNote({ id: "S-0001", title: "강연", kind: "video", origin: "x.vtt", captured: "2026-12-03", raw: [{ id: "t-5", label: "00:05", text: "Hello" }, { id: "t-65", label: "01:05", text: "World" }] });
	const first = buildSummaryMarkdown(RAW, LABELS, { tldr: "요약", sections: [{ title: "하나", items: [{ text: "가", refs: ["t-5"] }, { text: "나" }] }] });
	let t = replaceSection(text, "정리본", first.md);
	const before = parseSource(t);
	const more = buildSummaryMarkdown(RAW, LABELS, { tldr: "무시됨", sections: [{ title: "둘", items: [{ text: "다", refs: ["t-65"] }] }] }, { sectionsBefore: before.sections.length, itemsBefore: before.sections.reduce((k, s) => k + s.items.length, 0), noTldr: true });
	t = appendToSection(t, "정리본", more.md.split("\n"));
	const n = parseSource(t);
	assert.deepEqual(n.sections.map((s) => [s.id, s.title]), [["g1", "하나"], ["g2", "둘"]]);
	assert.deepEqual(allItems(n).map((i) => i.id), ["i1", "i2", "i3"]);
	assert.equal(n.tldr.includes("무시됨"), false);
	assert.equal(n.raw.length, 2, "the 원문 is untouched");
	assert.match(t, /\n## 원문\n/);
});
