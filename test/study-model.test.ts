import { test } from "node:test";
import assert from "node:assert/strict";
import {
	activeNode,
	addHighlight,
	addThread,
	allItems,
	anchorLabel,
	anchorOrder,
	answerLast,
	applyHighlight,
	buildSourceNote,
	buildTree,
	cleanRawText,
	clock,
	rawAround,
	rawSearch,
	insertImageAfter,
	nextItemId,
	removeImageItem,
	setImageAlt,
	flatNodes,
	labelFor,
	nextHighlightId,
	nextSourceId,
	parseInline,
	parseMap,
	parseSource,
	plainOf,
	rawLines,
	removeHighlight,
	replaceSection,
	safeName,
	serializeInline,
	serializeMap,
	setFmField,
	sourcesIn,
	splitTail,
} from "../src/study/model.ts";

// 가상의 노트: 영상 하나를 정리한 소스 노트
const NOTE = `---
type: study-source
id: S-0001
kind: video
origin: https://example.com/talk
captured: 2026-12-03
status: 정리됨
---

# 비용을 보는 법

## 정리본

> **한 줄 요약** 토큰이 아니라 작업 비용으로 본다.

### 1. 비용 · 15:05 ~ 19:00 ^g1
- 추론 단가가 내려가도 **사용량이 늘어서** 청구액은 오른다. [[#^t-905|15:05]] ^i1
- 토큰 대신 작업 하나를 끝내는 총비용으로 본다. [[#^t-964|16:04]] [[#^t-1020|17:00]] ^i2

### 2. 팀 ^g2
- 작은 팀은 문제와 사랑에 빠진다. ^i3

## 원문

\`15:05\` price of inference keeps dropping, the bill is rising. ^t-905

\`16:04\` thinking less about token cost and more about task cost. ^t-964

\`17:00\` it also includes the cost of storing the data. ^t-1020

## 내 주석
`;

test("anchor labels read like a person would", () => {
	assert.equal(anchorLabel("t-964"), "16:04");
	assert.equal(anchorLabel("t-3608"), "1:00:08");
	assert.equal(anchorLabel("p12-3"), "p.12");
	assert.equal(anchorLabel("s5"), "s.5");
	assert.equal(anchorLabel("c7"), "¶7");
	assert.equal(anchorLabel("x2-14"), "시트2!14행");
	assert.equal(anchorLabel("zzz"), "zzz");
	assert.equal(clock(59), "00:59");
});

test("inline markup round-trips", () => {
	for (const s of ["plain", "a **bold** b", "x ==mark==%%h1%% y", "**a ==b==%%h2%% c**", "==no id== here", "a == b"]) {
		assert.equal(serializeInline(parseInline(s)), s, s);
	}
	const segs = parseInline("a **bold** ==m==%%h1%%");
	assert.equal(plainOf(segs), "a bold m");
	assert.deepEqual(segs.map((x) => [x.bold, x.hl]), [[false, null], [true, null], [false, null], [false, "h1"]]);
});

test("a highlight can start in bold text and cross into plain text", () => {
	const md = "추론 **사용량이 늘어서** 전체 청구액";
	const shown = plainOf(parseInline(md));
	const start = shown.indexOf("늘어서");
	const out = applyHighlight(md, start, start + "늘어서 전체".length, "h1")!;
	assert.equal(plainOf(parseInline(out)), shown);
	const hl = parseInline(out).filter((s) => s.hl === "h1");
	assert.equal(plainOf(hl), "늘어서 전체");
	assert.equal(serializeInline(parseInline(out)), out);
});

test("a highlight never crosses another one", () => {
	const once = applyHighlight("alpha beta gamma", 0, 5, "h1")!;
	assert.equal(once, "==alpha==%%h1%% beta gamma");
	assert.equal(applyHighlight(once, 3, 8, "h2"), null);
	assert.equal(applyHighlight(once, 6, 10, "h2"), "==alpha==%%h1%% ==beta==%%h2%% gamma");
	assert.equal(applyHighlight("abc", 2, 2, "h1"), null);
});

test("tail: chips and block id", () => {
	assert.deepEqual(splitTail("본문 [[#^t-1|00:01]] [[#^t-2|00:02]] ^i9"), { body: "본문", chips: " [[#^t-1|00:01]] [[#^t-2|00:02]]", id: "i9" });
	assert.deepEqual(splitTail("그냥 글"), { body: "그냥 글", chips: "", id: "" });
});

test("parseSource reads 정리본, 원문, 내 주석", () => {
	const n = parseSource(NOTE);
	assert.equal(n.fm.status, "정리됨");
	assert.equal(n.title, "비용을 보는 법");
	assert.match(n.tldr, /작업 비용/);
	assert.deepEqual(n.sections.map((s) => [s.id, s.title, s.range, s.items.length]), [["g1", "비용", "15:05 ~ 19:00", 2], ["g2", "팀", "", 1]]);
	const items = allItems(n);
	assert.equal(items[0].id, "i1");
	assert.equal(items[0].md, "추론 단가가 내려가도 **사용량이 늘어서** 청구액은 오른다.");
	assert.deepEqual(items[1].refs, [{ id: "t-964", label: "16:04" }, { id: "t-1020", label: "17:00" }]);
	assert.equal(n.raw.length, 3);
	assert.deepEqual(n.raw[1], { id: "t-964", label: "16:04", md: "thinking less about token cost and more about task cost.", line: n.raw[1].line });
	assert.equal(labelFor(n, "t-905"), "15:05");
	assert.equal(labelFor(n, "p3"), "p.3");
	assert.deepEqual(n.highlights, []);
});

test("highlight in the summary: mark, entry, thread, answer, removal", () => {
	const shown = plainOf(parseInline("추론 단가가 내려가도 **사용량이 늘어서** 청구액은 오른다."));
	const start = shown.indexOf("사용량이");
	const r = addHighlight(NOTE, { anchor: "i1", start, end: start + 8, date: "2026-12-03" })!;
	assert.equal(r.id, "h1");
	assert.match(r.text, /추론 단가가 내려가도 \*\*==사용량이 늘어서==%%h1%%\*\* 청구액은 오른다\. \[\[#\^t-905\|15:05\]\] \^i1/);
	let n = parseSource(r.text);
	assert.equal(n.highlights.length, 1);
	assert.deepEqual([n.highlights[0].id, n.highlights[0].anchor, n.highlights[0].text, n.highlights[0].date], ["h1", "i1", "사용량이 늘어서", "2026-12-03"]);

	// a question, then the answer
	let t = addThread(r.text, "h1", "이게 무슨 뜻이야?", "")!;
	assert.deepEqual(parseSource(t).highlights[0].thread, [{ q: "이게 무슨 뜻이야?", a: "" }]);
	t = answerLast(t, "h1", "단가가 싸지면 더 쓴다.\n근거 [[#^t-905|15:05]]")!;
	n = parseSource(t);
	assert.deepEqual(n.highlights[0].thread, [{ q: "이게 무슨 뜻이야?", a: "단가가 싸지면 더 쓴다.\n근거 [[#^t-905|15:05]]" }]);
	t = addThread(t, "h1", "더 쉽게", "예를 들면…")!;
	assert.equal(parseSource(t).highlights[0].thread.length, 2);

	// a second highlight, on a raw line
	const r2 = addHighlight(t, { anchor: "t-964", start: 0, end: 13, date: "2026-12-04" })!;
	assert.equal(r2.id, "h2");
	assert.match(r2.text, /`16:04` ==thinking less==%%h2%% about token cost/);
	n = parseSource(r2.text);
	assert.deepEqual(n.highlights.map((h) => [h.id, h.anchor]), [["h1", "i1"], ["h2", "t-964"]]);
	assert.equal(n.highlights[0].thread.length, 2, "the first thread is kept when another entry is added");

	// remove the first one: the mark and the whole entry (with its thread) go
	const gone = removeHighlight(r2.text, "h1");
	assert.doesNotMatch(gone, /%%h1%%/);
	assert.match(gone, /추론 단가가 내려가도 \*\*사용량이 늘어서\*\* 청구액은 오른다\./);
	n = parseSource(gone);
	assert.deepEqual(n.highlights.map((h) => h.id), ["h2"]);
	assert.equal(n.highlights[0].thread.length, 0);
	assert.equal(nextHighlightId(gone), "h3");
});

test("a highlight on a line that is not there is refused", () => {
	assert.equal(addHighlight(NOTE, { anchor: "nope", start: 0, end: 3, date: "2026-12-03" }), null);
	const r = addHighlight(NOTE, { anchor: "i3", start: 0, end: 4, date: "2026-12-03" })!;
	assert.equal(addHighlight(r.text, { anchor: "i3", start: 2, end: 6, date: "2026-12-03" }), null, "overlap");
});

test("a note with no 내 주석 section gets one", () => {
	const bare = NOTE.replace(/\n## 내 주석\n$/, "\n");
	const r = addHighlight(bare, { anchor: "i3", start: 0, end: 4, date: "2026-12-03" })!;
	assert.match(r.text, /\n## 내 주석\n- \[\[#\^i3\|작은 팀\]\] · 2026-12-03 \^h1\n$/);
});

test("rawLines cleans text, keeps ids unique, and never writes markup", () => {
	const lines = rawLines([
		{ id: "c1", text: "a == b **x**\n  next   line %% ^zz" },
		{ id: "c1", text: "dup id" },
		{ id: "t-5", label: "", text: "  " },
		{ id: "p2", label: "제33조", text: "조문" },
	]);
	assert.deepEqual(lines, ["`¶1` a = = b * *x* * next line % % ^c1", "`¶1` dup id ^c1-2", "`제33조` 조문 ^p2"]);
	assert.equal(cleanRawText("a ^b1"), "a");
});

test("buildSourceNote → parseSource", () => {
	const text = buildSourceNote({ id: "S-0007", title: "규정 해설", kind: "hwpx", origin: "원본/규정.hwpx", captured: "2026-12-03", raw: [{ id: "c1", label: "제1조", text: "목적" }, { id: "c2", label: "제1조", text: "정의" }] });
	const n = parseSource(text);
	assert.equal(n.fm.type, "study-source");
	assert.equal(n.fm.kind, "hwpx");
	assert.equal(n.fm.status, "정리 전");
	assert.equal(n.title, "규정 해설");
	assert.deepEqual(n.raw.map((r) => [r.id, r.label, r.md]), [["c1", "제1조", "목적"], ["c2", "제1조", "정의"]]);
	assert.equal(n.sections.length, 0);
	assert.equal(setFmField(text, "status", "정리됨").match(/^status: .*$/m)![0], "status: 정리됨");
});

test("replaceSection replaces 정리본 and leaves the rest", () => {
	const text = buildSourceNote({ id: "S-0001", title: "T", kind: "text", origin: "x", captured: "2026-12-03", raw: [{ id: "c1", text: "본문" }] });
	const next = replaceSection(text, "정리본", "> 요약\n\n### 1. 절 ^g1\n- 항목 ^i1");
	const n = parseSource(next);
	assert.equal(n.tldr, "요약");
	assert.equal(n.sections[0].items[0].id, "i1");
	assert.equal(n.raw.length, 1);
	assert.match(next, /## 원문/);
});

const MAP = `---
type: study-map
version: 3
updated: 2026-12-03
---

# AI 시대의 리더십

- 투자·인프라
  - [[SNR302#^g1|AWS 설비투자와 가속기]]
- 비용·ROI
  - [[SNR302#^i2|토큰 vs 작업 비용]]
  - [[SNR302#^i1|한계비용 하락 전망]]
  - [[다른 소스|AI 가치 예측과 증명]]
- 실천

## 연결
- 토큰 vs 작업 비용 ↔ 한계비용 하락 전망
`;

test("지식 체계도 parse / serialize", () => {
	const m = parseMap(MAP);
	assert.equal(m.title, "AI 시대의 리더십");
	assert.equal(m.version, "3");
	assert.deepEqual(m.nodes.map((n) => [n.title, n.children.length]), [["투자·인프라", 1], ["비용·ROI", 3], ["실천", 0]]);
	assert.deepEqual(m.nodes[1].children[0], { title: "토큰 vs 작업 비용", src: "SNR302", anchor: "i2", children: [] });
	assert.deepEqual(m.nodes[1].children[2], { title: "AI 가치 예측과 증명", src: "다른 소스", children: [] });
	assert.deepEqual(m.links, [["토큰 vs 작업 비용", "한계비용 하락 전망"]]);
	const again = parseMap(serializeMap(m, "2026-12-03"));
	assert.deepEqual(again.nodes, m.nodes);
	assert.deepEqual(again.links, m.links);
});

test("where am I in the map", () => {
	const m = parseMap(MAP);
	assert.equal(flatNodes(m.nodes).length, 7);
	assert.equal(activeNode(m.nodes, "SNR302", ["i2", "g1"])!.node.title, "토큰 vs 작업 비용");
	assert.equal(activeNode(m.nodes, "SNR302", ["i99", "g1"])!.node.title, "AWS 설비투자와 가속기", "falls back to the section");
	assert.deepEqual(activeNode(m.nodes, "SNR302", ["i2"])!.path.map((n) => n.title), ["비용·ROI"]);
	assert.equal(activeNode(m.nodes, "없는 소스", ["i1"]), null);
});

test("source tree: folders first, empty folders kept, natural order", () => {
	const base = "13 Study/NB/01 자료";
	const tree = buildTree(
		base,
		[`${base}/키노트`, `${base}/빈 폴더`],
		[
			{ path: `${base}/Senior/세션 10.md`, name: "세션 10", fm: { id: "S-0010", kind: "video", status: "정리됨" } },
			{ path: `${base}/Senior/세션 2.md`, name: "세션 2", fm: { id: "S-0002", kind: "video" } },
			{ path: `${base}/루트 소스.md`, name: "루트 소스", fm: { id: "S-0001", kind: "pdf" } },
			{ path: "13 Study/NB/기타/x.md", name: "x", fm: {} },
		],
	);
	assert.deepEqual(tree.children.map((c) => c.name), ["빈 폴더", "키노트", "Senior", "루트 소스"]);
	assert.equal(tree.children[2].type, "folder");
	assert.deepEqual(sourcesIn(tree).map((s) => s.name), ["세션 2", "세션 10", "루트 소스"]);
	assert.equal(sourcesIn(tree)[1].status, "정리됨");
	assert.equal(sourcesIn(tree)[0].status, "정리 전");
});

test("ids and names", () => {
	assert.equal(nextSourceId(["S-0001", "S-0009", "x"]), "S-0010");
	assert.equal(nextSourceId([]), "S-0001");
	assert.equal(safeName(' a/b:c*?"<>|#^[]d '), "a b c d");
	assert.equal(safeName("..."), "제목 없음");
});

test("a place with no node of its own belongs to the nearest node before it", () => {
	const m = parseMap(MAP);
	const n = parseSource(NOTE);
	const order = anchorOrder(n);
	assert.deepEqual(order, ["g1", "i1", "i2", "g2", "i3"]);
	// the map above points at SNR302#^g1, #^i2, #^i1 — a reader at i3 (section g2) is after i2
	const a = activeNode(m.nodes, "SNR302", ["i3", "g2"], order)!;
	assert.equal(a.node.anchor, "i2");
	assert.equal(activeNode(m.nodes, "SNR302", ["i3", "g2"])!.node.anchor, "g1", "with no order it falls back to the first node");
});

const WITH_LIST = `---
type: study-source
id: S-0001
kind: video
status: 정리됨
---

# 글

## 정리본

> **요약** 가

### 1. 첫 절 ^g1
첫 문단 [[#^t-5|00:05]] ^i1

- 목록 하나 ^i2
  - 아래 목록 ^i3
- 목록 둘 ^i4

둘째 문단 ^i5

### 2. 둘째 절 ^g2
마지막 문단 ^i6

## 원문

\`00:05\` Hello ^t-5

## 내 주석
`;

test("pictures: parsed as items, inserted as their own paragraph, removed, re-captioned", () => {
	const URL1 = "https://bucket.s3.ap-northeast-2.amazonaws.com/artifacts/studio/study/2026/12/a.png";
	// after a paragraph
	let r = insertImageAfter(WITH_LIST, "i1", { url: URL1, alt: "비용 흐름도 (직접 그림)", refs: ["t-5"] })!;
	assert.equal(r.id, "i7");
	assert.match(r.text, /첫 문단 \[\[#\^t-5\|00:05\]\] \^i1\n\n!\[비용 흐름도 직접 그림\]\(https:/);
	let n = parseSource(r.text);
	const img = allItems(n).find((i) => i.id === "i7")!;
	assert.deepEqual(img.image, { alt: "비용 흐름도 직접 그림", url: URL1 });
	assert.deepEqual(img.refs, [{ id: "t-5", label: "00:05" }]);
	assert.deepEqual(n.sections[0].items.map((i) => i.id), ["i1", "i7", "i2", "i3", "i4", "i5"]);
	// after a list item with a child: the child stays with its parent, the list is split around the picture
	r = insertImageAfter(WITH_LIST, "i2", { url: URL1, alt: "표" })!;
	n = parseSource(r.text);
	assert.deepEqual(n.sections[0].items.map((i) => i.id), ["i1", "i2", "i3", "i7", "i4", "i5"]);
	assert.match(r.text, /  - 아래 목록 \^i3\n\n!\[표\]\(.*\) \^i7\n\n- 목록 둘 \^i4/);
	// at the top of a section
	r = insertImageAfter(WITH_LIST, "g2", { url: URL1, alt: "절 도입" })!;
	n = parseSource(r.text);
	assert.deepEqual(n.sections[1].items.map((i) => i.id), ["i7", "i6"]);
	assert.equal(n.sections[1].items[0].image?.alt, "절 도입");
	// unknown anchor, raw lines are not places for pictures
	assert.equal(insertImageAfter(WITH_LIST, "nope", { url: URL1, alt: "x" }), null);
	assert.equal(insertImageAfter(WITH_LIST, "t-5", { url: URL1, alt: "x" }), null);
	// caption and removal
	r = insertImageAfter(WITH_LIST, "i5", { url: URL1, alt: "처음" })!;
	const cap = setImageAlt(r.text, r.id, "고친 캡션")!;
	assert.equal(parseSource(cap).sections[0].items.find((i) => i.id === r.id)!.image!.alt, "고친 캡션");
	const gone = removeImageItem(cap, r.id)!;
	assert.equal(gone, WITH_LIST);
	assert.equal(removeImageItem(WITH_LIST, "i1"), null, "only pictures are removed this way");
	assert.equal(nextItemId(WITH_LIST), "i7");
});

test("reading the 원문: windows around anchors, search, missing anchors", () => {
	const raw = Array.from({ length: 12 }, (_, i) => ({ id: `t-${i * 10}`, label: `00:${String(i).padStart(2, "0")}`, md: i === 7 ? "The unit is cost per task, not tokens" : `line ${i}`, line: i }));
	const r = rawAround(raw, ["^t-20", "t-90", "zz"], 1);
	assert.deepEqual(r.missing, ["zz"]);
	assert.equal(r.text, ["^t-10 [00:01] line 1", "^t-20 [00:02] line 2", "^t-30 [00:03] line 3", "…", "^t-80 [00:08] line 8", "^t-90 [00:09] line 9", "^t-100 [00:10] line 10"].join("\n"));
	// overlapping windows merge, edges are clipped
	assert.equal(rawAround(raw, ["t-0", "t-10"], 1).text.split("\n").length, 3);
	const s = rawSearch(raw, "cost TASK");
	assert.match(s, /\^t-70 \[00:07\] The unit is cost per task/);
	assert.match(s, /\^t-60 /, "one block of context");
	assert.equal(rawSearch(raw, "nothing here"), "");
	assert.equal(rawSearch(raw, "a"), "", "one-letter words are not searched");
});
