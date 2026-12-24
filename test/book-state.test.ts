import test from "node:test";
import assert from "node:assert/strict";
import { EditorState, type StateCommand, type Transaction } from "@codemirror/state";
import { bookState, docInfo, endPlace, enter, fileText, fillSlot, insertBlock, joinBack, joinNext, standAt } from "../src/book/state.ts";
import { lineSepOf } from "../src/book/model.ts";

const open = (text: string) => bookState(text, lineSepOf(text));
const run = (s: EditorState, c: StateCommand): { s: EditorState; done: boolean } => {
	let out = s;
	const done = c({ state: s, dispatch: (t: Transaction) => (out = t.state) });
	return { s: out, done };
};
/** Move the cursor to the end of the first `word`. */
const at = (s: EditorState, word: string, end = true) => s.update({ selection: { anchor: s.doc.toString().indexOf(word) + (end ? word.length : 0) } }).state;
const type = (s: EditorState, t: string) => s.update(s.replaceSelection(t)).state;

const HEAD = "---\norder: \"01\"\ntarget_chars: 3000\n---\n\n# 첫 걸음\n\n## 작은 제목\n\n> [!info]- 쓰기 메모 (출판 전 지움)\n> - 할 말\n>   - 더 할 말\n\n> [!tip]- 얼개\n> 1. 장면\n\n<!-- 여기부터 본문 -->\n\n";
const FILE = `${HEAD}가나다 라마.\n\n바사아.\n`;

test("열고 그대로 두면 바이트까지 같다", () => {
	for (const t of [
		"", "\n", "가", FILE, FILE.replace(/\n/g, "\r\n"), "가\r\n나\n다\r라\r\n", "\uFEFF---\na: 1\n---\n본문", "끝 공백  \n\n\n\t\n",
		"%% 주석 %%\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nx\n```\n<div>\n\n> [!note] 상자\n> 글\n", "a\u2028b\u0085c\fd\n", "가\u1100\u1161\n",
	]) assert.equal(fileText(open(t)), t);
});

test("고쳐도 줄바꿈 방식은 그대로다", () => {
	const s = type(at(open("가\r\n\r\n나"), "가"), "각");
	assert.equal(fileText(s), "가각\r\n\r\n나");
});

test("숨긴 부분은 어떤 편집으로도 바뀌지 않는다", () => {
	const s = open(FILE);
	const all = s.update({ selection: { anchor: 0, head: s.doc.length } }).state;
	const cut = all.update(all.replaceSelection("")).state;
	const t = fileText(cut);
	for (const keep of ["order: \"01\"", "> [!info]- 쓰기 메모 (출판 전 지움)\n> - 할 말\n>   - 더 할 말\n", "\n> [!tip]- 얼개\n> 1. 장면\n", "<!-- 여기부터 본문 -->\n"]) assert.ok(t.includes(keep), keep);
	assert.ok(!t.includes("가나다"));
	// 숨긴 곳 한가운데를 직접 겨눠도
	const p = FILE.indexOf("할 말");
	assert.equal(fileText(s.update({ changes: { from: p, to: p + 1, insert: "X" } }).state), FILE);
	assert.equal(fileText(s.update({ changes: { from: 0, insert: "X" } }).state), FILE);
	const m = open("가\n\n> [!info]- 메모\n> 나");
	assert.equal(fileText(m.update({ changes: { from: m.doc.length, insert: "X" } }).state), fileText(m));
	// 메모에 걸친 범위는 글 쪽만 지워진다
	const from = FILE.indexOf("작은"), to = FILE.indexOf("라마");
	const part = fileText(s.update({ changes: { from, to } }).state);
	assert.ok(part.includes("> - 할 말\n>   - 더 할 말\n\n> [!tip]- 얼개\n> 1. 장면\n\n<!-- 여기부터 본문 -->\n\n라마."), part);
});

test("본문을 모두 지운 뒤에도 쓸 자리가 있고, 쓴 글은 메모에 붙지 않는다", () => {
	let s = open(FILE);
	s = at(s, "가나다", false);
	s = s.update({ selection: { anchor: s.selection.main.head, head: s.doc.length } }).state;
	s = type(s, "");
	s = type(s, "새 글");
	assert.ok(fileText(s).includes("<!-- 여기부터 본문 -->\n\n새 글"), fileText(s));
});

test("커서는 숨긴 줄·빈 구분 줄·그림 위에 서지 않는다", () => {
	const s = open(`${HEAD}가\n\n![설명](s3://b/k.png)\n\n나`);
	const { blocked } = docInfo(s.doc);
	for (let p = 0; p <= s.doc.length; p++) {
		const h = s.update({ selection: { anchor: p } }).state.selection.main.head;
		assert.ok(!blocked[s.doc.lineAt(h).number - 1], `pos ${p}`);
	}
	// 문단 끝에서 오른쪽 한 칸 = 다음 문단
	const t = open("가\n\n나");
	assert.equal(t.update({ selection: { anchor: 1 } }).state.update({ selection: { anchor: 2 } }).state.selection.main.head, 3);
	// 클릭은 그 줄 끝에 머문다
	assert.equal(t.update({ selection: { anchor: 2 }, userEvent: "select.pointer" }).state.selection.main.head, 1);
	assert.equal(standAt(t.doc, 2, -1), 1);
});

test("Enter는 새 문단, 목록과 인용은 이어서", () => {
	assert.equal(fileText(run(at(open("가나"), "가"), enter).s), "가\n\n나");
	let s = run(at(open("가"), "가"), enter).s;
	s = type(run(s, enter).s, "나");
	assert.equal(fileText(s), "가\n\n\n\n나");
	assert.equal(docInfo(s.doc).layout.seps.size, 2);
	assert.equal(fileText(run(at(open("- 가"), "가"), enter).s), "- 가\n- ");
	assert.equal(fileText(run(at(open("9. 가"), "가"), enter).s), "9. 가\n10. ");
	assert.equal(fileText(run(at(open("> 가"), "가"), enter).s), "> 가\n> ");
	// 빈 항목에서 Enter = 목록 끝, 그 자리에서 바로 쓴다
	s = run(run(at(open("- 가"), "가"), enter).s, enter).s;
	assert.equal(fileText(type(s, "나")), "- 가\n\n나");
	// 소제목 첫 글자 앞에서 Enter = 소제목이 통째로 내려간다
	assert.equal(fileText(run(at(open("가\n\n## 나"), "## "), enter).s), "가\n\n\n\n## 나");
});

test("Backspace·Delete는 문단을 한 번에 잇는다", () => {
	assert.equal(fileText(run(at(open("가\n\n나"), "나", false), joinBack).s), "가나");
	assert.equal(fileText(run(at(open("가\n\n나"), "가"), joinNext).s), "가나");
	assert.equal(fileText(run(at(open("가\n\n## 나"), "## "), joinBack).s), "가\n\n나");
	// Enter를 되돌리는 Backspace
	const e = run(at(open("가\n\n나"), "가"), enter).s;
	assert.equal(fileText(run(e, joinBack).s), "가\n\n나");
	// 그림이나 메모 뒤에서는 아무 일도 없다
	for (const t of ["![a](s3://b/k.png)\n\n나", `${HEAD}나`]) {
		const r = run(at(open(t), "나", false), joinBack);
		assert.equal(r.done, true);
		assert.equal(fileText(r.s), t);
	}
	assert.equal(run(at(open("가나"), "가"), joinBack).done, false);
});

test("한 덩어리 넣기는 있던 글을 덮어쓰지 않는다", () => {
	const ins = (t: string, w: string) => fileText(at(open(t), w).update(insertBlock(at(open(t), w), "## 새")).state);
	assert.equal(ins("가나\n\n다", "가"), "가나\n\n## 새\n\n다");
	assert.equal(ins("가나\n다", "가"), "가나\n\n## 새\n\n다");
	assert.equal(ins("가나", "가나"), "가나\n\n## 새\n\n");
	assert.equal(ins(`${HEAD}`, "본문 -->"), `${HEAD}## 새\n\n`);
	// 고른 글이 있어도 지우지 않는다
	let s = open("가나\n\n다");
	s = s.update({ selection: { anchor: 0, head: 2 } }).state;
	assert.equal(fileText(s.update(insertBlock(s, "- a")).state), "가나\n\n- a\n\n다");
	// 표 안에서는 표 뒤에
	assert.equal(ins("| a | b |\n|---|---|\n| 1 | 2 |\n\n다", "| a"), "| a | b |\n|---|---|\n| 1 | 2 |\n\n## 새\n\n다");
	assert.equal(fileText(open("").update(insertBlock(open(""), "## 새")).state), "## 새\n\n");
});

test("그림 자리는 그 줄만 바뀐다", () => {
	const s = open("가\n\n[그림: 지도]\n\n나");
	assert.equal(fileText(s.update(fillSlot(s, 4, "![지도](s3://b/k.png)")!).state), "가\n\n![지도](s3://b/k.png)\n\n나");
	assert.equal(fillSlot(s, 0, "x"), null);
});

test("메모나 그림으로 끝나는 꼭지에도 쓸 줄을 연다", () => {
	for (const t of ["---\na: 1\n---", "> [!info]- 메모\n> 가", "> [!info]- 메모\n> 가\n", "![a](s3://b/k.png)", "가\n\n![a](s3://b/k.png)\n"]) {
		const s = open(t).update(endPlace(open(t))).state;
		const typed = fileText(type(s, "글"));
		assert.ok(typed.startsWith(t), typed);
		assert.ok(typed.endsWith("\n\n글") || t.startsWith("---"), JSON.stringify(typed));
		assert.ok(!docInfo(s.doc).blocked[s.doc.lineAt(s.selection.main.head).number - 1]);
	}
	const s = open("가\n");
	assert.equal(fileText(type(s.update(endPlace(s)).state, "나")), "가나\n");
});
