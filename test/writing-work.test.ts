import { test } from "node:test";
import assert from "node:assert/strict";
import {
	adoptLoose,
	binderMarkdown,
	binderPaths,
	bookHtml,
	buildBinder,
	cleanForCompile,
	compileMarkdown,
	compileParts,
	dailyNeeded,
	daysLeft,
	docBaseName,
	docBodyOf,
	flatten,
	insertNode,
	joinNotes,
	lineDiff,
	mdToHtml,
	locate,
	moveNode,
	newDocText,
	newWorkText,
	parseBinderItems,
	parseDoc,
	parseLog,
	parseWorkMeta,
	pruneMissing,
	removeNode,
	snapshotName,
	splitNotes,
	upsertLog,
	withDocBody,
	withDocNotes,
	writeBinder,
	writtenToday,
	type WorkDoc,
} from "../src/writing/work/model.ts";

const HUB = `---
type: writing-work
title: 바다의 시간
target: 80000
deadline: 2027-03-31
---
# 바다의 시간

작품 소개 한 줄.

## 원고
- [[1장 떠남]]
	- [[장면 1]]
	- [[장면 2]]
- [[2장 항구|항구]]
  - [장면 3](원고/장면%203.md)

## 자료
- [[인물 노트]]

## 휴지통

## 메모
자유롭게.
`;

const resolve = (l: string) => (l.includes("없는") ? null : `W/${l.replace(/^원고\//, "").replace(/\.md$/, "")}.md`);

test("binder: parse nested items in sections (tabs and spaces, wiki and md links)", () => {
	const items = parseBinderItems(HUB);
	assert.deepEqual(
		items.map((i) => [i.section, i.depth, i.link]),
		[
			["원고", 0, "1장 떠남"],
			["원고", 1, "장면 1"],
			["원고", 1, "장면 2"],
			["원고", 0, "2장 항구"],
			["원고", 1, "원고/장면 3.md"],
			["자료", 0, "인물 노트"],
		],
	);
	const b = buildBinder(items, resolve);
	assert.equal(b.원고.length, 2);
	assert.deepEqual(
		b.원고[0].children.map((c) => c.path),
		["W/장면 1.md", "W/장면 2.md"],
	);
	assert.equal(b.원고[1].children[0].path, "W/장면 3.md");
	assert.equal(b.자료[0].path, "W/인물 노트.md");
	assert.equal(binderPaths(b).size, 6);
});

test("binder: write back keeps other text and sections", () => {
	const b = buildBinder(parseBinderItems(HUB), resolve);
	moveNode(b, "W/장면 2.md", { section: "원고", parent: null, index: 0 });
	const md = binderMarkdown(b, (p) => `[[${p.slice(2, -3)}]]`);
	const out = writeBinder(HUB, md);
	assert.match(out, /작품 소개 한 줄\./);
	assert.match(out, /## 메모\n자유롭게\./);
	assert.match(out, /## 원고\n- \[\[장면 2\]\]\n- \[\[1장 떠남\]\]\n\t- \[\[장면 1\]\]\n- \[\[2장 항구\]\]\n\t- \[\[장면 3\]\]\n\n## 자료/);
	assert.match(out, /## 휴지통\n\n## 메모/);
	// round-trip
	const again = buildBinder(parseBinderItems(out), (l) => `W/${l}.md`);
	assert.deepEqual(flatten(again.원고).map((f) => [f.path, f.depth]), flatten(b.원고).map((f) => [f.path, f.depth]));
});

test("binder: missing sections are appended", () => {
	const out = writeBinder("---\ntype: writing-work\n---\n# 제목\n", { 원고: "- [[a]]", 자료: "", 휴지통: "" });
	assert.match(out, /# 제목\n\n## 원고\n- \[\[a\]\]\n\n## 자료\n\n## 휴지통\n$/);
});

test("binder: move, insert, remove, locate", () => {
	const b = buildBinder(parseBinderItems(HUB), resolve);
	// into own child → refused
	assert.equal(moveNode(b, "W/1장 떠남.md", { section: "원고", parent: "W/장면 1.md", index: 0 }), false);
	// nest 2장 under 1장 at end
	assert.ok(moveNode(b, "W/2장 항구.md", { section: "원고", parent: "W/1장 떠남.md", index: 2 }));
	assert.deepEqual(
		flatten(b.원고).map((f) => `${f.depth}${f.path.slice(2, -3)}`),
		["01장 떠남", "1장면 1", "1장면 2", "12장 항구", "2장면 3"],
	);
	// same-list move down accounts for removal
	assert.ok(moveNode(b, "W/장면 1.md", { section: "원고", parent: "W/1장 떠남.md", index: 2 }));
	assert.deepEqual(
		b.원고[0].children.map((c) => c.path),
		["W/장면 2.md", "W/장면 1.md", "W/2장 항구.md"],
	);
	// to trash
	assert.ok(moveNode(b, "W/장면 2.md", { section: "휴지통", parent: null, index: 0 }));
	assert.equal(locate(b, "W/장면 2.md")?.section, "휴지통");
	assert.ok(insertNode(b, "W/새.md", { section: "자료", parent: null, index: 99 }));
	assert.equal(b.자료[1].path, "W/새.md");
	// remove lifts children
	assert.ok(removeNode(b, "W/2장 항구.md"));
	assert.equal(locate(b, "W/장면 3.md")?.parent, "W/1장 떠남.md");
});

test("binder: adopt loose files, prune missing", () => {
	const b = buildBinder(parseBinderItems(HUB), resolve);
	assert.equal(adoptLoose(b, "원고", ["W/장면 1.md", "W/새 장면.md"]), true);
	assert.equal(b.원고[2].path, "W/새 장면.md");
	assert.equal(adoptLoose(b, "원고", ["W/새 장면.md"]), false);
	assert.equal(
		pruneMissing(b, (p) => p !== "W/1장 떠남.md"),
		true,
	);
	assert.deepEqual(
		b.원고.map((n) => n.path),
		["W/장면 1.md", "W/장면 2.md", "W/2장 항구.md", "W/새 장면.md"],
	);
});

test("notes block: split, join, keep on body save", () => {
	const body = "본문 첫 줄.\n\n둘째 문단.";
	const joined = joinNotes(body, "인물 이름 확인\n- 날씨");
	assert.equal(joined, "본문 첫 줄.\n\n둘째 문단.\n\n%% 메모\n인물 이름 확인\n- 날씨\n%%");
	assert.deepEqual(splitNotes(joined), { body: "본문 첫 줄.\n\n둘째 문단.", notes: "인물 이름 확인\n- 날씨" });
	assert.equal(joinNotes(body, "  "), body);
	assert.deepEqual(splitNotes("%% 메모\n메모만\n%%"), { body: "", notes: "메모만" });
	const now = new Date(2026, 11, 20, 9, 5);
	let text = newDocText("장면 1", now, "D-abc123");
	text = withDocNotes(text, "메모 하나", now);
	text = withDocBody(text, "새 본문", "장면 1", now);
	assert.match(text, /\n새 본문\n\n%% 메모\n메모 하나\n%%\n$/);
	assert.equal(docBodyOf(text), "새 본문");
	text = withDocNotes(text, "", now);
	assert.equal(docBodyOf(text).trimEnd(), "새 본문");
	assert.ok(!text.includes("%%"));
});

test("parseDoc reads inspector fields", () => {
	const text = `---
type: writing-doc
id: D-x1
title: 장면 1
synopsis: 주인공이 바다를 처음 본다
status: 초고
label: 회상
keywords:
  - 바다
  - 아버지
target: 3,000
compile: false
created: 2026-12-20T09:05
updated: 2026-12-20
---

파도 소리.

%% 메모
고칠 것
%%
`;
	const d = parseDoc("W/원고/장면 1.md", "장면 1", text);
	assert.equal(d.title, "장면 1");
	assert.equal(d.synopsis, "주인공이 바다를 처음 본다");
	assert.equal(d.status, "초고");
	assert.equal(d.label, "회상");
	assert.deepEqual(d.keywords, ["바다", "아버지"]);
	assert.equal(d.target, 3000);
	assert.equal(d.compile, false);
	assert.equal(d.body, "파도 소리.");
	assert.equal(d.notes, "고칠 것");
	assert.equal(d.chars, 5);
	const blank = parseDoc("p", "이름", newDocText("", new Date(2026, 0, 1), "D-1"));
	assert.equal(blank.title, "이름");
	assert.equal(blank.compile, true);
	assert.equal(blank.status, "");
	assert.deepEqual(blank.keywords, []);
});

test("doc names avoid collisions", () => {
	assert.equal(docBaseName("장면", ["다른"]), "장면");
	assert.equal(docBaseName("장면", ["장면", "장면 2"]), "장면 3");
	assert.equal(docBaseName("a/b:c", []), "a b c");
});

test("work meta defaults and settings", () => {
	const m = parseWorkMeta("작품/바다/바다.md", HUB);
	assert.equal(m.title, "바다의 시간");
	assert.equal(m.folder, "작품/바다");
	assert.equal(m.target, 80000);
	assert.equal(m.deadline, "2027-03-31");
	assert.equal(m.pageSize, "A5");
	assert.equal(m.font, "명조");
	assert.equal(m.titles, true);
	const m2 = parseWorkMeta("x/y.md", "---\ncompile_page: A4\ncompile_titles: false\ndeadline: 언젠가\n---\n");
	assert.equal(m2.title, "y");
	assert.equal(m2.pageSize, "A4");
	assert.equal(m2.titles, false);
	assert.equal(m2.deadline, "");
	const nw = newWorkText("새 작품", new Date(2026, 11, 20, 10, 0), "[[원고/1장]]");
	assert.match(nw, /type: writing-work/);
	assert.deepEqual(
		parseBinderItems(nw).map((i) => i.link),
		["원고/1장"],
	);
});

test("progress log: today's count and daily need", () => {
	let log = upsertLog("", "2026-12-18", 1200, 1000);
	assert.match(log, /- 2026-12-18 1200 \(start:: 1000\)/);
	log = upsertLog(log, "2026-12-19", 2000, 0);
	log = upsertLog(log, "2026-12-19", 2100, 0);
	const e = parseLog(log);
	assert.deepEqual(
		e.map((x) => [x.date, x.total]),
		[
			["2026-12-18", 1200],
			["2026-12-19", 2100],
		],
	);
	assert.equal(writtenToday(e, "2026-12-20", 2600), 500);
	assert.equal(writtenToday(e, "2026-12-18", 1500), 500);
	assert.equal(writtenToday([], "2026-12-20", 900), 0);
	assert.equal(daysLeft("2026-12-20", "2026-12-29"), 10);
	assert.equal(daysLeft("2026-12-20", "2026-12-01"), 0);
	// 10,000 to go over 10 days → 1,000 a day (today's writing counts toward today)
	assert.equal(dailyNeeded(12000, 2500, "2026-12-20", "2026-12-29", 500), 1000);
	assert.equal(dailyNeeded(1000, 2000, "2026-12-20", "2026-12-29"), 0);
	assert.equal(dailyNeeded(5000, 0, "2026-12-20", ""), 0);
});

test("snapshots and line diff", () => {
	const now = new Date(2026, 11, 20, 9, 5);
	assert.equal(snapshotName(now), "2026-12-20 0905");
	assert.equal(snapshotName(now, "퇴고 전"), "2026-12-20 0905 퇴고 전");
	const d = lineDiff("a\nb\nc", "a\nc\nd");
	assert.deepEqual(
		d.map((x) => `${x.type[0]}${x.text}`),
		["sa", "db", "sc", "ad"],
	);
	assert.deepEqual(lineDiff("", "x").map((x) => x.type), ["del", "add"]);
});

test("compile: order, exclusions, comments stripped", () => {
	const mk = (path: string, title: string, body: string, compile = true): WorkDoc => ({
		...parseDoc(path, title, newDocText(title, new Date(2026, 0, 1), "D-1")),
		body,
		compile,
	});
	const docs = new Map<string, WorkDoc>([
		["a", mk("a", "1장", "")],
		["b", mk("b", "장면 1", "첫 문단 %%숨김%% 끝.\n\n\n\n둘째.")],
		["c", mk("c", "장면 2", "뺄 것", false)],
	]);
	const items = [
		{ path: "a", depth: 0, hasChildren: true },
		{ path: "b", depth: 1, hasChildren: false },
		{ path: "c", depth: 1, hasChildren: false },
		{ path: "zz", depth: 0, hasChildren: false },
	];
	const parts = compileParts(items, docs);
	assert.deepEqual(
		parts.map((p) => p.title),
		["1장", "장면 1"],
	);
	assert.equal(parts[1].body, "첫 문단  끝.\n\n둘째.");
	assert.equal(cleanForCompile("%% 메모\nx\n%%"), "");
	const md = compileMarkdown({ title: "바다", author: "윤우", titles: true }, parts);
	assert.equal(md, "# 바다\n\n윤우\n\n## 1장\n\n### 장면 1\n\n첫 문단  끝.\n\n둘째.\n");
	const md2 = compileMarkdown({ title: "바다", author: "", titles: false }, parts);
	assert.equal(md2, "# 바다\n\n첫 문단  끝.\n\n둘째.\n");
	const html = bookHtml({
		meta: parseWorkMeta("x/바다.md", "---\ntitle: <바다>\n---\n"),
		parts: parts.map((p) => ({ title: p.title, depth: p.depth, html: `<p>${p.body}</p>` })),
		date: "2026-12-20",
	});
	assert.match(html, /<h1>&lt;바다&gt;<\/h1>/);
	assert.match(html, /<h2>차례<\/h2>/);
	assert.match(html, /<section class="part chapter" id="p0"><h2 class="ptitle">1장<\/h2>/);
	assert.match(html, /<section class="part" id="p1"><h3 class="ptitle">장면 1<\/h3>/);
});

test("mdToHtml: prose blocks and inline marks", () => {
	const img = (t: string) => (t === "그림.png" ? "data:image/png;base64,AA" : null);
	const html = mdToHtml(
		"첫 줄\n둘째 줄 **굵게** *기울임* ==형광== [[노트|별칭]] [[폴더/노트#절]] <b>\n\n---\n\n> 인용\n> 이어서\n\n- 하나\n- 둘\n\n1. 첫째\n\n## 소제목\n\n![[그림.png|300]] ![[없는.png]] `**코드**`",
		img,
	);
	assert.equal(
		html,
		[
			"<p>첫 줄<br>둘째 줄 <strong>굵게</strong> <em>기울임</em> <mark>형광</mark> 별칭 노트 &lt;b&gt;</p>",
			"<hr>",
			"<blockquote><p>인용<br>이어서</p></blockquote>",
			"<ul><li>하나</li><li>둘</li></ul>",
			"<ol><li>첫째</li></ol>",
			"<h4>소제목</h4>",
			'<p><img src="data:image/png;base64,AA" alt="">  <code>**코드**</code></p>',
		].join("\n"),
	);
});

test("compileMarkdown demotes headings inside documents", () => {
	const md = compileMarkdown({ title: "책", author: "", titles: true }, [{ path: "a", title: "1장", depth: 0, body: "# 소제목\n\n본문 #태그" }]);
	assert.equal(md, "# 책\n\n## 1장\n\n### 소제목\n\n본문 #태그\n");
});
