import { test } from "node:test";
import assert from "node:assert/strict";
import { history, undo } from "@codemirror/commands";
import { type EditorState, StateEffect, StateField, MapMode } from "@codemirror/state";
import { bookState, docInfo, fileText, insertBlock } from "../src/book/state.ts";
import { findPlace, keepingCursor, placePicture, subjectAt } from "../src/book/illust-place.ts";
import { canMoveFigure, type Direction, moveFigure } from "../src/book/figure-move.ts";

const NEW = "s3://b/new.png";
const FIRST = "![하나](s3://b/1.png)";
const MADE = `![설명](${NEW})`;

/** The shape of the reported chapter; line numbers from 1 as in the report. */
const CHAPTER = [
	"---", "id: x", "part: 1", "title: t", "status: s", "a: 1", "b: 2", "c: 3", "---", // 1-9
	"", // 10
	"# 원리 5. 시험의 정체", // 11
	"", // 12
	"## 시험은 아는 걸 묻지 않는다, 꺼낼 수 있는 것만 묻는다", // 13
	"%%퇴고 「시험」: 고치기 %%", // 14
	"", // 15
	FIRST, // 16
	"", // 17
	"> [!info]- 쓰기 메모 (출판 전 지움)", "> 하나", "> 둘", "> 셋", "> 넷", "> 다섯", "> 여섯", "> 일곱", "> 여덟", "> 아홉", "> 열", "> 열하나", // 18-29
	"", // 30
	"<!-- 여기부터 본문 -->", // 31
	"", "", "", "", // 32-35
].join("\n");

const open = (text = CHAPTER, sep: "\n" | "\r\n" = "\n") => bookState(text, sep, history());
const onLine = (s: EditorState, n: number) => s.update({ selection: { anchor: s.doc.line(n).from }, filter: false }).state;
const lines = (s: EditorState) => fileText(s).split(/\r\n|\n/);
const lineOf = (s: EditorState, text: string) => lines(s).indexOf(text) + 1;
const put = (s: EditorState) => {
	const { anchor } = subjectAt(s);
	const pos = s.doc.line(anchor.line + 1).from;
	const spec = placePicture(s, anchor.kind, pos, NEW, "설명")!;
	return s.update(keepingCursor(s, spec, pos)).state;
};
const hiddenText = (s: EditorState) => docInfo(s.doc).layout.hidden.flatMap((h) => lines(s).slice(h.from, h.to + 1)).filter((l) => l.trim());
const writableUnder = (s: EditorState, n: number) => lines(s).some((l, i) => i >= n && !l && !docInfo(s.doc).blocked[i]);

test("커서가 있는 빈 줄에 들어간다: 메모와 주석 아래 본문 자리", () => {
	for (const at of [33, 35]) {
		const s = onLine(open(), at);
		assert.equal(docInfo(s.doc).blocked[at - 1], 0, `line ${at} is writable`);
		assert.deepEqual([subjectAt(s).anchor.kind, subjectAt(s).anchor.line], ["empty", at - 1]);
		const next = put(s);
		const made = lineOf(next, MADE);
		assert.ok(made > lineOf(next, "<!-- 여기부터 본문 -->"), `line ${at}: ${made}`);
		assert.equal(lines(next)[made - 2], "");
		assert.equal(lines(next)[made], "");
		assert.ok(writableUnder(next, made), "an empty line stays under the picture");
		assert.ok(next.doc.lineAt(next.selection.main.head).number > made, "the cursor goes under it");
		assert.deepEqual(hiddenText(next), hiddenText(s));
	}
	const next = put(onLine(open(), 33));
	assert.deepEqual(lines(next).slice(30), ["<!-- 여기부터 본문 -->", "", MADE, "", ""]);
});

test("문단 안의 커서: 그 블록 아래, 퇴고 메모 뒤", () => {
	const s = put(onLine(open(), 13));
	assert.deepEqual(lines(s).slice(12, 17), ["## 시험은 아는 걸 묻지 않는다, 꺼낼 수 있는 것만 묻는다", "%%퇴고 「시험」: 고치기 %%", "", MADE, ""]);
	const list = open("- 하나\n- 둘\n\n다음");
	assert.equal(fileText(put(onLine(list, 1))), `- 하나\n- 둘\n\n${MADE}\n\n다음`);
});

test("파일 끝과 두 문단 사이의 빈 줄", () => {
	assert.equal(fileText(put(onLine(open("가\n\n"), 3))), `가\n\n${MADE}\n\n`);
	const mid = open("가\n\n\n\n나");
	assert.equal(fileText(put(onLine(mid, 3))), `가\n\n${MADE}\n\n나`);
	// an empty line with only a comment after it keeps a line to write on
	const end = put(onLine(open("가\n\n\n\n<!-- 끝 -->"), 3));
	assert.ok(writableUnder(end, lineOf(end, MADE)));
	assert.ok(lineOf(end, MADE) < lineOf(end, "<!-- 끝 -->"));
	assert.equal(fileText(put(onLine(open("가\r\n\r\n", "\r\n"), 3))), `가\r\n\r\n${MADE}\r\n\r\n`);
});

test("사진 넣기(insertBlock)도 빈 줄에 넣는다", () => {
	const s = onLine(open(), 33);
	const next = s.update(insertBlock(s, MADE)).state;
	assert.equal(lineOf(next, MADE), 33);
});

/** As `placeAt` follows an empty line. */
const pinned = (s: EditorState) => {
	const pos = s.selection.main.head;
	const pin = StateField.define<number>({ create: () => pos, update: (p, tr) => (!tr.docChanged || p < 0 ? p : (tr.changes.mapPos(p, -1, MapMode.TrackDel) ?? -1)) });
	return { s: s.update({ effects: StateEffect.appendConfig.of(pin) }).state, pin, anchor: subjectAt(s).anchor };
};

test("빈 줄 자리: 다른 곳을 고치면 따라가고, 그 줄에 쓰거나 지우면 다시 고른다", () => {
	const { s, pin, anchor } = pinned(onLine(open("가\n\n\n\n나"), 3));
	const grown = s.update({ changes: { from: 0, insert: "앞 문단\n\n" } }).state;
	assert.equal(grown.doc.lineAt(findPlace(grown, anchor, grown.field(pin))!).number, 5);
	const written = s.update({ changes: { from: s.doc.line(3).from, insert: "새 글" } }).state;
	assert.equal(findPlace(written, anchor, written.field(pin)), null);
	const cut = s.update({ changes: { from: 0, to: s.doc.length, insert: "다른 글\n\n\n\n끝" }, filter: false }).state;
	assert.equal(findPlace(cut, anchor, cut.field(pin)), null);
	// a paper opened anew: only the one stretch between the same words
	assert.equal(findPlace(open("가\n\n\n\n나"), anchor), s.doc.line(3).from);
	assert.equal(findPlace(open("가\n\n\n\n다"), anchor), null);
	assert.equal(findPlace(open("가\n\n\n\n나\n\n가\n\n\n\n나"), anchor), null);
});

const move = (s: EditorState, dir: Direction, figure = MADE) => {
	const pos = s.doc.line(lineOf(s, figure)).from;
	const m = moveFigure(s, pos, dir);
	assert.equal(canMoveFigure(s, pos, dir), !!m);
	if (!m) return null;
	const next = s.update(m.spec).state;
	assert.equal(next.doc.lineAt(m.pos).text, figure);
	assert.deepEqual(hiddenText(next).sort(), hiddenText(s).sort(), "no memo or comment is touched");
	assert.equal(docInfo(next.doc).blocked[next.doc.lineAt(next.selection.main.head).number - 1], 0);
	return next;
};

test("옮기기: 문단을 지나 위아래로, 빈 줄은 하나씩", () => {
	const s = open(`가\n\n${MADE}\n\n나\n\n## 다`);
	const down = move(s, 1)!;
	assert.equal(fileText(down), `가\n\n나\n\n${MADE}\n\n## 다`);
	assert.equal(fileText(move(down, -1)!), fileText(s));
	assert.equal(fileText(move(s, -1)!), `${MADE}\n\n가\n\n나\n\n## 다`);
	const last = move(down, 1)!;
	assert.equal(fileText(last), `가\n\n나\n\n## 다\n\n${MADE}`);
	assert.equal(move(last, 1), null);
	assert.equal(move(move(s, -1)!, -1), null);
});

test("옮기기: 목록, 인용, 표, 다른 그림은 통째로. 퇴고 메모는 제 문단에 남는다", () => {
	const s = open(`${MADE}\n\n- 하나\n- 둘\n%%퇴고: ㄱ %%\n\n> 인용\n> 둘째\n\n|a|\n|--|\n|1|\n\n${FIRST}`);
	const one = move(s, 1)!;
	assert.equal(fileText(one), `- 하나\n- 둘\n%%퇴고: ㄱ %%\n\n${MADE}\n\n> 인용\n> 둘째\n\n|a|\n|--|\n|1|\n\n${FIRST}`);
	const two = move(one, 1)!;
	assert.ok(fileText(two).includes(`> 둘째\n\n${MADE}\n\n|a|`));
	assert.ok(fileText(move(move(two, 1)!, 1)!).endsWith(`${FIRST}\n\n${MADE}`));
	// a note on the picture itself travels with it
	const noted = open(`가\n\n${MADE}\n%%퇴고: 그림 %%\n\n나`);
	assert.equal(fileText(move(noted, 1)!), `가\n\n나\n\n${MADE}\n%%퇴고: 그림 %%`);
});

test("옮기기: 보고된 원고에서 메모 아래 본문 자리까지 갔다가 돌아온다", () => {
	const s = open(CHAPTER.replace(`${FIRST}\n\n`, `${FIRST}\n\n${MADE}\n\n`));
	const down = move(s, 1)!;
	assert.ok(lineOf(down, MADE) > lineOf(down, "<!-- 여기부터 본문 -->"));
	assert.ok(writableUnder(down, lineOf(down, MADE)));
	assert.equal(move(down, 1), null, "no drifting further");
	const back = move(down, -1)!;
	assert.equal(fileText(back), fileText(s));
	const up = move(s, -1)!;
	assert.equal(lines(up)[lineOf(up, MADE) + 1], FIRST);
	assert.equal(fileText(move(up, 1)!), fileText(s));
	// round trips do not pile up empty lines
	assert.equal(fileText(move(move(back, 1)!, -1)!), fileText(s));
});

test("옮기기: 가운데 메모는 함께 지나가고, 끝에 메모만 있어도 아래로 간다", () => {
	const s = open(`가\n\n${MADE}\n\n<!-- 주석 -->\n\n나`);
	assert.equal(fileText(move(s, 1)!), `가\n\n<!-- 주석 -->\n\n나\n\n${MADE}`);
	const end = open(`가\n\n${MADE}\n\n> [!info]- 메모\n> 글\n`);
	const down = move(end, 1)!;
	assert.ok(lineOf(down, MADE) > lineOf(down, "> 글"));
	assert.equal(move(down, 1), null);
	assert.ok(lineOf(move(down, -1)!, MADE) < lineOf(move(down, -1)!, "> [!info]- 메모") || lineOf(move(down, -1)!, MADE) === 1);
	// memos above and nothing seen: nowhere to go up
	const top = open(`---\nid: x\n---\n\n${MADE}\n\n가`);
	assert.equal(move(top, -1), null);
});

test("옮기기: 커서는 제 줄에 남고, 한 번에 되돌린다. CRLF도", () => {
	const s = onLine(open(`가\n\n${MADE}\n\n나나`), 5);
	const next = move(s, 1)!;
	assert.equal(next.doc.lineAt(next.selection.main.head).text, "나나");
	let back = next;
	undo({ state: next, dispatch: (t) => (back = t.state) });
	assert.equal(fileText(back), fileText(s));
	const crlf = open(`가\r\n\r\n${MADE}\r\n\r\n나`, "\r\n");
	assert.equal(fileText(move(crlf, 1)!), `가\r\n\r\n나\r\n\r\n${MADE}`);
	assert.equal(moveFigure(s, 0, 1), null, "only pictures move");
});
