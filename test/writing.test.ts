import { test } from "node:test";
import assert from "node:assert/strict";
import {
	bodyOfPiece,
	countChars,
	dateOfName,
	excerptOf,
	groupByMonth,
	monthGrid,
	monthStats,
	nameMatchesTitle,
	newPieceText,
	parsePiece,
	pieceBaseName,
	safeTitle,
	searchPieces,
	shiftMonth,
	titleOfName,
	withPiece,
	compareNewest,
} from "../src/writing/model.ts";

const at = (y: number, mo: number, d: number, h = 9, mi = 5) => new Date(y, mo - 1, d, h, mi);

test("file names: YYYY-MM-DD 제목, untitled, collisions, unsafe characters", () => {
	assert.equal(pieceBaseName("2026-01-09", "아침 산책", []), "2026-01-09 아침 산책");
	assert.equal(pieceBaseName("2026-01-09", "", []), "2026-01-09 제목 없음");
	assert.equal(pieceBaseName("2026-01-09", "", ["2026-01-09 제목 없음"]), "2026-01-09 제목 없음 2");
	assert.equal(pieceBaseName("2026-01-09", "a", ["2026-01-09 A", "2026-01-09 a 2"]), "2026-01-09 a 3");
	assert.equal(safeTitle('왜/어떻게: "질문" #1 [메모]'), "왜 어떻게 질문 1 메모");
	assert.equal(safeTitle("   "), "제목 없음");
	assert.equal(safeTitle("가".repeat(80)).length, 60);
});

test("name ↔ title", () => {
	assert.equal(dateOfName("2026-01-09 아침 산책"), "2026-01-09");
	assert.equal(dateOfName("메모"), "");
	assert.equal(titleOfName("2026-01-09 아침 산책"), "아침 산책");
	assert.equal(titleOfName("2026-01-09 제목 없음"), "");
	assert.equal(titleOfName("2026-01-09 제목 없음 3"), "");
	assert.ok(nameMatchesTitle("2026-01-09 아침 산책", "2026-01-09", "아침 산책"));
	assert.ok(nameMatchesTitle("2026-01-09 아침 산책 2", "2026-01-09", "아침 산책"));
	assert.ok(nameMatchesTitle("2026-01-09 제목 없음", "2026-01-09", ""));
	assert.ok(!nameMatchesTitle("2026-01-09 제목 없음", "2026-01-09", "새 제목"));
});

test("new piece and parse", () => {
	const t = newPieceText(at(2026, 1, 9, 22, 10));
	assert.match(t, /^---\ntype: writing\ntitle: ""\ncreated: 2026-01-09T22:10\nupdated: 2026-01-09\n---\n/);
	const p = parsePiece("x/2026-01-09 제목 없음.md", "2026-01-09 제목 없음", t);
	assert.equal(p.date, "2026-01-09");
	assert.equal(p.time, "22:10");
	assert.equal(p.title, "");
	assert.equal(p.body, "");
	assert.equal(p.chars, 0);
});

test("parse: title from frontmatter, else file name, else first heading; date from name when no created", () => {
	const a = parsePiece("p", "2026-02-01 이름 제목", "---\ntitle: 앞 제목\n---\n본문");
	assert.equal(a.title, "앞 제목");
	assert.equal(a.date, "2026-02-01");
	assert.equal(a.time, "");
	const b = parsePiece("p", "2026-02-01 이름 제목", "본문만");
	assert.equal(b.title, "이름 제목");
	const c = parsePiece("p", "2026-02-01 제목 없음", "# 본문 제목\n\n글");
	assert.equal(c.title, "본문 제목");
	assert.equal(c.chars, countChars("# 본문 제목\n\n글"));
});

test("withPiece keeps other frontmatter, sets title + updated, replaces the body", () => {
	const t = "---\ntype: writing\ntitle: \"\"\ncreated: 2026-01-09T22:10\nupdated: 2026-01-09\nfrom: \"[[x]]\"\n---\n\n옛 글\n";
	const out = withPiece(t, "새 글\r\n둘째 줄  \n\n", "새 제목: 부제", at(2026, 1, 10));
	assert.match(out, /title: "새 제목: 부제"/);
	assert.match(out, /updated: 2026-01-10/);
	assert.match(out, /created: 2026-01-09T22:10/);
	assert.match(out, /from: "\[\[x\]\]"/);
	assert.equal(bodyOfPiece(out), "새 글\n둘째 줄\n");
	const empty = withPiece(t, "", "", at(2026, 1, 10));
	assert.match(empty, /title: ""/);
	assert.equal(bodyOfPiece(empty), "");
});

test("counts and excerpt", () => {
	assert.equal(countChars("가 나\n다"), 3);
	assert.equal(excerptOf("# 제목\n\n**굵게** [[링크|보이는 말]] ![[a.png]]\n- 목록"), "제목 굵게 보이는 말 목록");
	assert.equal(excerptOf("가".repeat(200), 10), "가".repeat(10) + "…");
});

const piece = (name: string, body = "", created = "") =>
	parsePiece(`d/${name}.md`, name, `---\ntitle: ""\n${created ? `created: ${created}\n` : ""}---\n${body}`);

test("library: order, search, months", () => {
	const ps = [piece("2026-01-03 가", "사과"), piece("2026-02-01 나", "배", "2026-02-01T08:00"), piece("2026-02-01 다", "사과 배", "2026-02-01T21:00")].sort(compareNewest);
	assert.deepEqual(ps.map((p) => p.title), ["다", "나", "가"]);
	assert.deepEqual(searchPieces(ps, "사과").map((p) => p.title), ["다", "가"]);
	assert.deepEqual(searchPieces(ps, "사과 배").map((p) => p.title), ["다"]);
	assert.deepEqual(searchPieces(ps, "  ").length, 3);
	assert.deepEqual(groupByMonth(ps).map((g) => [g.month, g.pieces.length]), [["2026-02", 2], ["2026-01", 1]]);
	assert.deepEqual(monthStats("2026-02", ps), { pieces: 2, days: 1, chars: 4 });
	assert.equal(shiftMonth("2026-01", -1), "2025-12");
	assert.equal(shiftMonth("2026-12", 1), "2027-01");
});

test("month grid: Monday start, whole weeks, pieces on their day", () => {
	const ps = [piece("2026-01-09 가"), piece("2026-01-09 나", "", "2026-01-09T07:00"), piece("2025-12-29 다")];
	const weeks = monthGrid("2026-01", ps, true);
	// 2026-01-01 is a Thursday → the grid starts on Monday 2025-12-29.
	assert.equal(weeks[0][0].iso, "2025-12-29");
	assert.equal(weeks[0][0].inMonth, false);
	assert.equal(weeks[0][0].pieces.length, 1);
	assert.equal(weeks[0][3].iso, "2026-01-01");
	assert.ok(weeks.every((w) => w.length === 7));
	const last = weeks[weeks.length - 1];
	assert.ok(last.some((c) => c.iso === "2026-01-31"));
	const jan9 = weeks.flat().find((c) => c.iso === "2026-01-09")!;
	assert.deepEqual(jan9.pieces.map((p) => p.title), ["가", "나"]);
	const sun = monthGrid("2026-01", [], false);
	assert.equal(sun[0][0].iso, "2025-12-28");
});

import { applyInk, diffText, inkPieces, INK_MS, parsePrefs, DEFAULT_PREFS, postmarkDate } from "../src/writing/focus-model.ts";

test("focus prefs: defaults, bad values, clamped volume", () => {
	assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
	assert.deepEqual(parsePrefs({ theme: "rain", music: false, volume: 3, font: "x", keys: "yes" }), { ...DEFAULT_PREFS, theme: "rain", music: false, volume: 1 });
	assert.equal(parsePrefs({ theme: "moon" }).theme, "snow");
	assert.equal(postmarkDate("2026-12-19"), "2026.12.19");
});

test("ink: diff of typing, deleting, replacing", () => {
	assert.deepEqual(diffText("abc", "abXc"), { at: 2, removed: 0, inserted: 1 });
	assert.deepEqual(diffText("abc", "ac"), { at: 1, removed: 1, inserted: 0 });
	assert.deepEqual(diffText("가나", "가낙"), { at: 1, removed: 1, inserted: 1 });
	assert.deepEqual(diffText("", "안녕"), { at: 0, removed: 0, inserted: 2 });
});

test("ink: runs move with edits, fade out, and split the text", () => {
	let runs = applyInk([], diffText("ab", "abc"), 0); // c typed at t=0
	assert.deepEqual(runs, [{ start: 2, len: 1, t: 0 }]);
	runs = applyInk(runs, diffText("abc", "Xabc"), 100); // X typed before it
	assert.deepEqual(runs, [{ start: 0, len: 1, t: 100 }, { start: 3, len: 1, t: 0 }]);
	assert.deepEqual(inkPieces("Xabc", runs, 200), [{ text: "X", age: 100 }, { text: "ab", age: null }, { text: "c", age: 200 }]);
	// IME: the syllable being composed is replaced in place → one fresh run, the old one dropped
	runs = applyInk([{ start: 1, len: 1, t: 0 }], diffText("가나", "가낙"), 50);
	assert.deepEqual(runs, [{ start: 1, len: 1, t: 50 }]);
	// old runs are dropped
	assert.deepEqual(applyInk([{ start: 0, len: 1, t: 0 }], diffText("a", "ab"), INK_MS + 1), [{ start: 1, len: 1, t: INK_MS + 1 }]);
	// runs past the end are clipped
	assert.deepEqual(inkPieces("ab", [{ start: 1, len: 5, t: 0 }], 10), [{ text: "a", age: null }, { text: "b", age: 10 }]);
});

test("focus prefs: paper", () => {
	assert.equal(parsePrefs(null).paper, "postcard");
	assert.equal(parsePrefs({ paper: "glass" }).paper, "glass");
	assert.equal(parsePrefs({ paper: "원고지" }).paper, "postcard");
	assert.equal(parsePrefs({ font: "typewriter" }).font, "typewriter");
});
