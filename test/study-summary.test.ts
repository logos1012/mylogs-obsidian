import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSummaryMarkdown } from "../src/study/summary.ts";
import { activeNode, anchorOrder, allItems, buildSourceNote, parseMap, parseSource, replaceSection } from "../src/study/model.ts";

test("summary markdown: ids, chips, dropped refs, no markup injection", () => {
	const raw = new Set(["t-5", "t-65"]);
	const labels = new Map([["t-5", "00:05"], ["t-65", "01:05"]]);
	const { md, dropped, items } = buildSummaryMarkdown(raw, labels, {
		tldr: "두 문장으로 ==요약==. 끝.",
		sections: [
			{ title: "도입", range: "00:05 ~ 01:00", items: [{ text: "첫 항목 **굵게** [[링크]]", refs: ["t-5", "^t-5", "t-999"] }, { text: "  ", refs: [] }] },
			{ title: "본론", items: [{ text: "둘째 항목 ^zz", refs: ["t-65"] }] },
		],
	});
	assert.equal(dropped, 1);
	assert.equal(items, 2);
	assert.equal(md, [
		"> **한 줄 요약** 두 문장으로 = =요약= =. 끝.",
		"",
		"### 1. 도입 · 00:05 ~ 01:00 ^g1",
		"- 첫 항목 * *굵게* * 링크 [[#^t-5|00:05]] ^i1",
		"",
		"### 2. 본론 ^g2",
		"- 둘째 항목 [[#^t-65|01:05]] ^i2",
	].join("\n"));
});

test("a written summary reads back, and the map finds the place", () => {
	const text = buildSourceNote({ id: "S-0001", title: "강연", kind: "video", origin: "x.vtt", captured: "2026-12-03", raw: [{ id: "t-5", label: "00:05", text: "Hello" }, { id: "t-65", label: "01:05", text: "World" }] });
	const { md } = buildSummaryMarkdown(new Set(["t-5", "t-65"]), new Map(), { tldr: "요약", sections: [{ title: "도입", items: [{ text: "인사", refs: ["t-5"] }] }, { title: "본론", items: [{ text: "세계", refs: ["t-65"] }, { text: "또 하나", refs: ["t-65"] }] }] });
	const n = parseSource(replaceSection(text, "정리본", md));
	assert.deepEqual(n.sections.map((s) => [s.id, s.title, s.items.length]), [["g1", "도입", 1], ["g2", "본론", 2]]);
	assert.deepEqual(allItems(n).map((i) => [i.id, i.refs[0]?.id, i.refs[0]?.label]), [["i1", "t-5", "00:05"], ["i2", "t-65", "01:05"], ["i3", "t-65", "01:05"]]);
	const map = parseMap("# 지도\n\n- 묶음\n  - [[강연#^g1|도입]]\n  - [[강연#^g2|본론]]\n");
	assert.equal(activeNode(map.nodes, "강연", ["i3", "g2"], anchorOrder(n))!.node.title, "본론");
});
