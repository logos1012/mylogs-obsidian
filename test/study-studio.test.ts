import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBriefMd, buildCardsMd, buildQuizMd, layoutMindmap, mindmapSource, parseCards, parseQuiz, splitRefs } from "../src/study/studio.ts";
import { splitFrontmatter } from "../src/study/model.ts";

const R1 = { note: "첫 세션", id: "t-905", label: "15:05" };

test("cards: written as list pairs and read back with their chips", () => {
	const md = buildCardsMd({ title: "첫 세션", source: "첫 세션", created: "2026-12-03", cards: [
		{ q: "추론 단가가 내려가도 청구서가 오르는 이유는?", a: "사용량이 늘어서", refs: [R1] },
		{ q: "줄바꿈이\n있는 질문 [[링크]]", a: "답", refs: [] },
	] });
	const fm = splitFrontmatter(md).fm;
	assert.equal(fm.kind, "cards");
	assert.equal(fm.count, "2");
	const back = parseCards(md);
	assert.equal(back.length, 2);
	assert.deepEqual(back[0], { q: "추론 단가가 내려가도 청구서가 오르는 이유는?", a: "사용량이 늘어서", refs: [R1] });
	assert.equal(back[1].q, "줄바꿈이 있는 질문 링크");
});

test("quiz: options, the right one and the explanation survive a round trip", () => {
	const md = buildQuizMd({ title: "t", source: "s", created: "2026-12-03", items: [
		{ q: "무엇이 기본 단위가 되어야 하나?", options: ["토큰", "작업", "GPU 시간", "사용자 수"], answer: 1, why: "발언자는 작업 비용을 말한다.", refs: [R1] },
	] });
	const items = parseQuiz(md);
	assert.equal(items.length, 1);
	assert.deepEqual(items[0].options, ["토큰", "작업", "GPU 시간", "사용자 수"]);
	assert.equal(items[0].answer, 1);
	assert.equal(items[0].why, "발언자는 작업 비용을 말한다.");
	assert.deepEqual(items[0].refs, [R1]);
	assert.deepEqual(parseQuiz("### 1. 보기가 없다\n> 해설"), []);
});

test("brief is plain markdown under a frontmatter; refs are split out of text", () => {
	const md = buildBriefMd({ title: "t", source: "s", created: "2026-12-03", markdown: "## 핵심\n- 하나" });
	assert.equal(splitFrontmatter(md).fm.kind, "brief");
	assert.match(md, /^# 브리핑 · t$/m);
	assert.deepEqual(splitRefs("답 [[A#^t-1|00:01]] [[A#^t-2|00:02]]"), { text: "답", refs: [{ note: "A", id: "t-1", label: "00:01" }, { note: "A", id: "t-2", label: "00:02" }] });
});

test("mind map layout: columns by depth, parents centred on their children, collapsed branches hidden", () => {
	const nodes = [
		{ title: "묶음 A", children: [{ title: "a1", src: "S", anchor: "g1", children: [] }, { title: "a2", src: "S", anchor: "g2", children: [] }] },
		{ title: "묶음 B", children: [{ title: "b1", children: [] }] },
	];
	const L = layoutMindmap("루트", nodes, new Set());
	assert.equal(L.nodes.length, 6);
	assert.equal(L.edges.length, 5);
	const by = (t: string) => L.nodes.find((n) => n.title === t)!;
	assert.ok(by("묶음 A").x > L.root.x && by("a1").x > by("묶음 A").x, "left to right");
	assert.equal(by("묶음 A").y, (by("a1").y + by("a2").y) / 2);
	assert.equal(L.root.y, (by("묶음 A").y + by("묶음 B").y) / 2);
	assert.equal(by("a1").y, 0);
	assert.ok(by("b1").y > by("a2").y, "no overlap");
	assert.equal(by("a1").branch, 0);
	assert.equal(by("b1").branch, 1);
	const C = layoutMindmap("루트", nodes, new Set(["0"]));
	assert.equal(C.nodes.length, 4, "묶음 A's children are folded");
	assert.ok(C.nodes.find((n) => n.title === "묶음 A")!.collapsed);
	// a source's sections as a map
	const m = mindmapSource({ title: "체계", nodes }, { title: "문서", name: "문서", sections: [{ title: "절1", id: "g1", items: [] }] }, "doc", "노트북");
	assert.equal(m.title, "문서");
	assert.equal(m.nodes[0].src, "문서");
	assert.equal(mindmapSource({ title: "체계", nodes }, null, "map", "노트북").title, "노트북");
});
