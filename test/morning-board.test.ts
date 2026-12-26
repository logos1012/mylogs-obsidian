import assert from "node:assert/strict";
import { test } from "node:test";
import { dayStartIn, withDayStart } from "../src/book/model.ts";
import { byTopic, cheerFor, countBook, countPieces, openingWords, wroteOn } from "../src/morning/do-board.ts";
import { T } from "../src/morning/strings.ts";

test("one cheer a day: the same all day, another the next day, round and round", () => {
	assert.equal(T.cheers.length, 20);
	assert.equal(new Set(T.cheers).size, 20);
	assert.equal(cheerFor("2026-03-01", T.cheers), cheerFor("2026-03-01", T.cheers));
	assert.notEqual(cheerFor("2026-03-01", T.cheers), cheerFor("2026-03-02", T.cheers));
	assert.equal(cheerFor("2026-03-01", T.cheers), cheerFor("2026-03-21", T.cheers));
});

test("a chapter with headings and memos only has no words yet", () => {
	assert.equal(openingWords("---\nstatus: 쓰기 전\n---\n# 하나\n\n## 소제목\n\n> [!info]- 쓰기 메모\n> 이렇게 써 보자\n\n<!-- 숨김 -->\n"), "");
	assert.equal(openingWords("# 하나\n\n첫 **문장**이다.\n\n- 둘째 줄\n"), "첫 문장이다. 둘째 줄");
	assert.equal(openingWords(`# 하나\n\n${"가".repeat(50)}\n`, 10), `${"가".repeat(10)}…`);
});

test("the book is counted by part; a long chapter does not make up for an empty one", () => {
	const c = (part: string, chars: number, target: number, done = false) => ({ part, chars, target, done });
	const n = countBook([c("", 100, 100, true), c("1부", 300, 100, true), c("1부", 0, 100), c("2부", 50, 100)], (x) => x.done);
	assert.deepEqual([n.chars, n.target, n.done, n.total], [450, 400, 2, 4]);
	assert.equal(n.ratio, 250 / 400);
	assert.deepEqual(n.parts.map((p) => [p.name, p.done, p.chapters.length, p.chars, p.target]), [["", 1, 1, 100, 100], ["1부", 1, 2, 300, 200], ["2부", 0, 1, 50, 100]]);
	assert.equal(countBook([c("", 10, 0)], () => false).ratio, null);
});

const piece = (date: string, updated: string, chars: number, prompt = "") => ({ date, updated, chars, prompt });

test("written today: a piece with words made or saved today", () => {
	assert.equal(wroteOn([piece("2026-03-02", "2026-03-02", 10)], "2026-03-02"), true);
	assert.equal(wroteOn([piece("2026-02-20", "2026-03-02", 10)], "2026-03-02"), true);
	assert.equal(wroteOn([piece("2026-03-01", "2026-03-01", 10)], "2026-03-02"), false);
	assert.equal(wroteOn([piece("2026-03-02", "2026-03-02", 0)], "2026-03-02"), false, "a piece only opened");
});

test("pieces go under their topic; one without a topic stands by itself", () => {
	const all = [piece("2026-03-03", "", 5, "바다"), piece("2026-03-02", "", 5), piece("2026-03-01", "", 0, "산"), piece("2026-02-28", "", 5, " 바다 "), piece("2026-02-27", "", 5)];
	assert.deepEqual(byTopic(all).map((t) => [t.topic, t.pieces.length]), [["바다", 2], ["", 1], ["", 1]]);
});

test("pieces counted: all, this month, the last days and the run of days", () => {
	const all = [piece("2026-03-01", "2026-03-02", 100), piece("2026-02-28", "2026-02-28", 50), piece("2026-02-10", "", 7), piece("2026-03-03", "", 0)];
	const n = countPieces(all, "2026-03-03", 5);
	assert.deepEqual([n.pieces, n.chars, n.thisMonth, n.recentDays, n.streak], [3, 157, 1, 3, 3]);
	assert.deepEqual(n.recent.map((x) => x.on), [false, true, true, true, false]);
	assert.equal(countPieces(all, "2026-03-05").streak, 0);
});

test("the size of the book before the day's first save is kept once", () => {
	assert.equal(dayStartIn(null, "2026-03-02", "책/원고"), null);
	const one = withDayStart(null, "2026-03-02", "책/원고", 1000)!;
	assert.equal(dayStartIn(one, "2026-03-02", "책/원고"), 1000);
	assert.equal(withDayStart(one, "2026-03-02", "책/원고", 1200), null);
	assert.equal(dayStartIn(withDayStart(one, "2026-03-02", "다른/원고", 5), "2026-03-02", "책/원고"), 1000);
	assert.equal(dayStartIn(one, "2026-03-03", "책/원고"), null, "another day");
	assert.equal(dayStartIn("{broken", "2026-03-02", "책/원고"), null);
});
