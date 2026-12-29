import test from "node:test";
import assert from "node:assert/strict";
import { history, redo, undo } from "@codemirror/commands";
import { type EditorState, type StateCommand, type Transaction, type TransactionSpec } from "@codemirror/state";
import { chapterOf, headingAt, findQuote, lineSepOf, noteText, openingSide, outlineOf, parseBlocks, parseNote, quoteRange, quoteSelection, revisionNotes, withoutNotes } from "../src/book/model.ts";
import { piecesOf } from "../src/book/pages.ts";
import { addNote, bookState, changeNote, docInfo, endPlace, enter, fileText, insertBlock, joinBack, joinNext, removeNote } from "../src/book/state.ts";

const open = (text: string) => bookState(text, lineSepOf(text), history());
const run = (s: EditorState, c: StateCommand): EditorState => {
	let out = s;
	c({ state: s, dispatch: (t: Transaction) => (out = t.state) });
	return out;
};
const at = (s: EditorState, word: string, end = true) => s.update({ selection: { anchor: s.sliceDoc().indexOf(word) + (end ? word.length : 0) } }).state;
const type = (s: EditorState, t: string) => s.update(s.replaceSelection(t)).state;
const apply = (s: EditorState, spec: TransactionSpec | null) => s.update(spec!).state;
const note = (s: EditorState, word: string, text: string, quote = "") => apply(s, addNote(s, s.sliceDoc().indexOf(word), text, quote));
const lines = (t: string) => t.split("\n");

test("퇴고 메모 한 줄: 쓰고 다시 읽는다", () => {
	for (const n of [
		{ text: "여기 다듬기", quote: "", done: false },
		{ text: "숫자 50%", quote: "고른 말", done: true },
		{ text: "a: 「b」", quote: "", done: false },
	]) assert.deepEqual(parseNote(noteText(n)), n);
	assert.equal(noteText({ text: "가", quote: "", done: false }), "%%퇴고: 가 %%");
	assert.equal(noteText({ text: "가", quote: "나", done: true }), "%%퇴고 완료 「나」: 가 %%");
	assert.equal(noteText({ text: "끝 %% 표 | 둘\n줄", quote: "", done: false }), "%%퇴고: 끝 ％％ 표 ｜ 둘 줄 %%");
	for (const other of ["%% 주석 %%", "<!-- 퇴고: 가 -->", "%% 퇴고하자 %%", "%%퇴고: 가 %% 본문 %%x%%", "본문 %%퇴고: 가 %%"]) assert.equal(parseNote(other), null, other);
});

test("퇴고 메모는 책, 글자 수, PDF 쪽에 흔적이 없다", () => {
	const bare = "---\npart: 하나\n---\n\n# 제목\n## 부제\n\n첫 문단.\n\n둘째 문단.\n\n- 가\n- 나\n\n> 인용\n> 둘\n\n| a |\n|---|\n| 1 |\n\n끝 문단.\n";
	let s = open(bare);
	for (const w of ["제목", "첫 문단", "둘째", "- 가", "> 인용", "| a", "끝"]) s = note(s, w, "고치기 | %%");
	const marked = fileText(s);
	assert.equal(revisionNotes(lines(marked)).length, 7);
	assert.deepEqual(withoutNotes(lines(marked)), lines(bare));
	assert.deepEqual(piecesOf(marked, "하나"), piecesOf(bare, "하나"));
	const c = chapterOf("a/01 제목.md", marked);
	assert.equal(c.chars, chapterOf("a/01 제목.md", bare).chars);
	assert.equal(c.notes, 7);
	assert.equal(c.memos, 0);
	assert.ok(!piecesOf(marked).map((p) => p.html).join("").includes("고치기"));
	assert.ok(parseBlocks(lines(marked)).filter((b) => b.note).every((b) => b.kind === "comment"));
});

test("메모는 그 문단 아래에 쌓이고, 다른 주석은 목록에 없다", () => {
	let s = open("첫 문단 하나.\n\n<!-- 그대로 -->\n\n%% 주석 %%\n\n둘째.\n");
	s = note(s, "첫", "하나");
	s = note(s, "첫", "둘", "문단 하나");
	assert.equal(fileText(s), "첫 문단 하나.\n%%퇴고: 하나 %%\n%%퇴고 「문단 하나」: 둘 %%\n\n<!-- 그대로 -->\n\n%% 주석 %%\n\n둘째.\n");
	const list = revisionNotes(lines(fileText(s)));
	assert.deepEqual(list.map((n) => [n.text, n.where, n.at?.from, n.done]), [["하나", "첫 문단 하나.", 0, false], ["둘", "문단 하나", 0, false]]);
	// 빈 문단에서 적으면 앞 문단에, 인용은 덩어리 끝에
	assert.equal(fileText(apply(open("가\n\n\n\n"), addNote(open("가\n\n\n\n"), 3, "ㄱ"))), "가\n%%퇴고: ㄱ %%\n\n\n\n");
	assert.equal(fileText(note(open("> 가\n> 나"), "가", "ㄱ")), "> 가\n> 나\n%%퇴고: ㄱ %%");
	assert.equal(addNote(open(""), 0, "ㄱ"), null);
	assert.equal(addNote(open("가"), 0, "  "), null);
});

test("완료, 고치기, 지우기, 되돌리기: 글은 그대로다", () => {
	const bare = "가나.\n\n다라.\n";
	let s = note(open(bare), "가나", "고침");
	const one = fileText(s);
	const raw = () => lines(fileText(s))[1];
	s = apply(s, changeNote(s, 1, raw(), { done: true }));
	assert.equal(raw(), "%%퇴고 완료: 고침 %%");
	assert.equal(chapterOf("a/01 x.md", fileText(s)).notes, 0);
	s = apply(s, changeNote(s, 1, raw(), { text: "다시" }));
	assert.equal(raw(), "%%퇴고 완료: 다시 %%");
	// 줄이 밀려도 찾는다
	s = s.update({ changes: { from: 0, insert: "새\n\n" } }).state;
	s = apply(s, removeNote(s, 1, "%%퇴고 완료: 다시 %%"));
	assert.equal(fileText(s), `새\n\n${bare}`);
	assert.equal(removeNote(s, 1, "%%퇴고: 없음 %%"), null);
	let u = note(open(bare), "가나", "고침");
	u = run(u as EditorState, undo as StateCommand);
	assert.equal(fileText(u), bare);
	assert.equal(fileText(run(u, redo as StateCommand)), one);
	// 줄바꿈이 CRLF 인 파일
	const crlf = note(open("가\r\n\r\n나"), "가", "ㄱ");
	assert.equal(fileText(crlf), "가\r\n%%퇴고: ㄱ %%\r\n\r\n나");
});

test("메모가 달린 문단 끝에서 그대로 쓰고, Enter 뒤에도 메모는 제 문단에 남는다", () => {
	const s = note(open("가.\n\n나."), "가", "ㄱ");
	assert.equal(fileText(type(at(s, "가."), "더")), "가.더\n%%퇴고: ㄱ %%\n\n나.");
	const e = run(at(s, "가."), enter);
	const typed = type(e, "새");
	assert.equal(fileText(typed), "가.\n%%퇴고: ㄱ %%\n\n새\n\n나.");
	assert.equal(revisionNotes(lines(fileText(typed)))[0].at?.from, 0);
	assert.ok(!docInfo(e.doc).blocked[e.doc.lineAt(e.selection.main.head).number - 1]);
	// Backspace 한 번이면 되돌아간다
	assert.equal(fileText(run(e, joinBack)), fileText(s));
	// 마지막 문단에서도
	const last = note(open("가."), "가", "ㄱ");
	const l = run(at(last, "가."), enter);
	assert.equal(fileText(type(l, "새")), "가.\n%%퇴고: ㄱ %%\n\n새");
	assert.equal(fileText(run(l, joinBack)), "가.\n%%퇴고: ㄱ %%\n");
	// 목록과 인용
	assert.equal(fileText(run(at(note(open("- 가"), "가", "ㄱ"), "가"), enter)), "- 가\n%%퇴고: ㄱ %%\n- ");
	assert.equal(fileText(run(at(note(open("> 가"), "가", "ㄱ"), "가"), enter)), "> 가\n%%퇴고: ㄱ %%\n> ");
	// 문단 가운데에서 Enter 하면 메모는 뒷부분과 함께 간다
	assert.equal(fileText(run(at(note(open("가나"), "가", "ㄱ"), "가"), enter)), "가\n\n나\n%%퇴고: ㄱ %%");
	// 종이 아래를 눌러도 메모 뒤에 쓸 줄이 있다
	const end = apply(last, endPlace(last));
	assert.equal(fileText(type(end, "새")), "가.\n%%퇴고: ㄱ %%\n\n새");
});

test("메모가 사이에 있어도 문단을 잇고, 메모는 이은 문단 아래에 남는다", () => {
	const s = note(open("가.\n\n나.\n\n다."), "가", "ㄱ");
	const want = "가.나.\n%%퇴고: ㄱ %%\n\n다.";
	assert.equal(fileText(run(at(s, "나.", false), joinBack)), want);
	assert.equal(fileText(run(at(s, "가."), joinNext)), want);
	const both = note(s, "나", "ㄴ");
	assert.equal(fileText(run(at(both, "나.", false), joinBack)), "가.나.\n%%퇴고: ㄱ %%\n\n%%퇴고: ㄴ %%\n\n다.");
	// 메모 다음이 제목이나 그림이면 아무것도 지우지 않는다
	const h = note(open("가.\n\n## 나"), "가", "ㄱ");
	assert.equal(fileText(run(at(h, "가."), joinNext)), fileText(h));
});

test("고른 글을 지우거나 덩어리를 넣어도 메모 줄은 남는다", () => {
	const s = note(open("가나.\n\n다라."), "가", "ㄱ");
	const all = s.update({ selection: { anchor: 0, head: s.doc.length } }).state;
	assert.ok(fileText(type(all, "")).includes("%%퇴고: ㄱ %%"));
	assert.ok(fileText(run(all, enter)).includes("%%퇴고: ㄱ %%"));
	assert.equal(fileText(apply(s, insertBlock(at(s, "가나"), "## 새"))), "가나.\n%%퇴고: ㄱ %%\n\n## 새\n\n다라.");
});

test("개요: # 부터 #### 까지, 코드와 메모 안의 것은 빼고", () => {
	const t = "---\n# 앞머리\n---\n\n# 장 **제목**\n\n## 둘\n\n```\n# 코드\n```\n\n> [!info]- 쓰기 메모\n> ## 메모 안\n\n<!--\n# 주석\n-->\n\n%%\n## 주석\n%%\n\n### 셋\n#### 넷\n##### 다섯\n#태그\n## \n";
	const o = outlineOf(lines(t));
	assert.deepEqual(o.map((h) => [h.level, h.title]), [[1, "장 제목"], [2, "둘"], [3, "셋"], [4, "넷"]]);
	assert.equal(headingAt(o, 0), -1);
	assert.equal(headingAt(o, o[1].line), 1);
	assert.equal(headingAt(o, o[2].line - 1), 1);
	assert.equal(headingAt(o, 999), 3);
	assert.deepEqual(outlineOf(["글만"]), []);
});

test("옆 칸: 고른 적 없으면 넓은 창에서 개요, 좁으면 아무것도", () => {
	assert.equal(openingSide(undefined, 1400), "outline");
	assert.equal(openingSide(undefined, 900), null);
	assert.equal(openingSide("revs", 1400), "revs");
	assert.equal(openingSide("revs", 900), null);
	assert.equal(openingSide(null, 1400), null);
});

/** What the paper paints for each note: the words between the two spots. */
const painted = (t: string) => {
	const l = t.split(/\r\n|\n/);
	return revisionNotes(l).map((n) => {
		const r = quoteRange(l, n);
		return r && l.slice(r.from.line, r.to.line + 1).join("\n").slice(r.from.ch, l.slice(r.from.line, r.to.line).join("\n").length + (r.to.line > r.from.line ? 1 : 0) + r.to.ch);
	});
};
/** A note made with `selected` dragged from its `k`th appearance. */
const drag = (t: string, selected: string, k = 1) => {
	const s = open(t);
	const flat = s.doc.toString();
	let pos = -1;
	for (let i = 0; i < k; i++) pos = flat.indexOf(selected.replace(/\r\n/g, "\n"), pos + 1);
	return fileText(apply(s, addNote(s, pos, "고침", selected)));
};
const stored = (t: string) => t.split(/\r\n|\n/).find((l) => l.startsWith("%%"));

test("고른 말: 짧으면 통째로, 길면 앞머리와 끝말로 적고 고른 만큼 칠한다", () => {
	const short = "가장 먼저 해야 할 일은 기출을 보는 것이다";
	const a = drag(`앞. ${short}. 뒤.`, short);
	assert.equal(stored(a), `%%퇴고 「${short}」: 고침 %%`);
	assert.deepEqual(painted(a), [short]);

	const long = "당신은 멍청하지 않다. 단지 멍청하다고 믿을 뿐이다. 그로 인해 당신은 가능성을 잃는다. 생각했던 것보다 더 많은 일을 해낼 수 있다.";
	const b = drag(`서두. ${long} 마무리.`, long);
	assert.match(stored(b)!, /^%%퇴고 「당신은 멍청하지 않다\. 단지 멍청하다」…「[^」]+해낼 수 있다\.」: 고침 %%$/);
	assert.ok(stored(b)!.length < long.length);
	assert.deepEqual(painted(b), [long]);

	// 끝말이 고른 글 안에 또 있으면, 끝까지 칠할 만큼 길게 적는다
	const rep = `처음 ${"그리고 다시 한 번 더 반복하는 말이다. ".repeat(4)}`.trim();
	assert.deepEqual(painted(drag(rep, rep)), [rep]);
	assert.deepEqual(quoteSelection("  "), { quote: "" });
	const x = "가".repeat(61);
	assert.deepEqual(painted(drag(x, x)), [x]);
});

test("고른 말: 두 번째 말, 「」와 | 가 든 말, 여러 문단, 표와 인용", () => {
	const second = drag("그리고 하나, 그리고 둘.", "그리고", 2);
	assert.equal(stored(second), "%%퇴고 「그리고」#2: 고침 %%");
	const l = second.split("\n");
	assert.equal(quoteRange(l, revisionNotes(l)[0])!.from.ch, 8);

	const brackets = "앞 「용어」 를 설명한 뒤";
	const b = drag(`${brackets}.`, brackets);
	assert.equal(stored(b), "%%퇴고 「앞 「용어」…「를 설명한 뒤」: 고침 %%");
	assert.deepEqual(painted(b), [brackets]);

	// 여러 문단을 고르면 첫 문단 몫만
	const two = drag("첫 문단 끝말.\n\n둘째 문단.", "끝말.\n\n둘째");
	assert.equal(two, "첫 문단 끝말.\n%%퇴고 「끝말.」: 고침 %%\n\n둘째 문단.");
	assert.deepEqual(painted(two), ["끝말."]);
	// 앞 줄바꿈부터 끌었으면 고른 말이 있는 문단에
	const lead = drag("가.\n\n나다.", "\n\n나다");
	assert.equal(lead, "가.\n\n나다.\n%%퇴고 「나다」: 고침 %%");

	const table = drag("| a | b |\n|---|---|\n| 하나 | 둘 |", "하나 | 둘");
	assert.deepEqual(painted(table), ["하나 | 둘"]);
	const quote = drag("> 첫 줄 말\n> 둘째 줄", "첫 줄 말");
	assert.equal(quote, "> 첫 줄 말\n> 둘째 줄\n%%퇴고 「첫 줄 말」: 고침 %%");
	assert.deepEqual(painted(quote), ["첫 줄 말"]);
	assert.equal(drag("가나\r\n\r\n다라", "다라"), "가나\r\n\r\n다라\r\n%%퇴고 「다라」: 고침 %%");
});

test("고른 말: 예전 메모도 칠하고, 글이 바뀌면 점만 남긴다", () => {
	assert.deepEqual(painted("가나다 라마.\n%%퇴고 「나다」: ㄱ %%\n%%퇴고: ㄴ %%\n%%퇴고 완료 「라마」: ㄷ %%"), ["나다", null, "라마"]);
	assert.deepEqual(painted("바뀐 글.\n%%퇴고 「나다」: ㄱ %%"), [null]);
	assert.deepEqual(painted("처음만 남음.\n%%퇴고 「처음」…「끝」: ㄱ %%"), [null]);
	// 다른 문단의 같은 말은 칠하지 않는다
	assert.deepEqual(painted("나다.\n\n라마.\n%%퇴고 「나다」: ㄱ %%"), [null]);
	assert.deepEqual(painted("%%퇴고 「나다」: ㄱ %%"), [null]);
	assert.equal(findQuote("말 하나", { quote: "말", nth: 5 })!.from, 0);
	// 완료를 눌러도 고른 말은 그대로 적혀 있다
	const n = { text: "ㄱ", quote: "앞", tail: "끝", nth: 3, done: true };
	assert.equal(noteText(n), "%%퇴고 완료 「앞」…「끝」#3: ㄱ %%");
	assert.deepEqual(parseNote(noteText(n)), n);
});

test("고른 말이 적힌 메모도 책과 글자 수를 바꾸지 않는다", () => {
	const bare = "# 제목\n\n그리고 그리고 긴 문단이다.\n\n끝.";
	const marked = drag(bare, "그리고 긴 문단");
	assert.deepEqual(piecesOf(marked), piecesOf(bare));
	assert.equal(chapterOf("a/01 x.md", marked).chars, chapterOf("a/01 x.md", bare).chars);
});
