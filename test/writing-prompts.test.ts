import { test } from "node:test";
import assert from "node:assert/strict";
import { BANK_SIZE, generatePrompt, GENRES, genreOf, seeded, waGwa } from "../src/writing/prompt-bank.ts";
import { canSwap, clock, dayMapText, dayState, emptyRecord, mapFileName, newDay, parseAiTopics, parseRecord, recentTopics, secondsLeft, serializeRecord, spanMin, stampMs, streak } from "../src/writing/prompt-model.ts";
import { newPieceText, parsePiece } from "../src/writing/model.ts";
import { isMindmapText, parseMindmap } from "../src/mindmap/model.ts";
import { parseFrontmatterText } from "../src/pinboard/model.ts";

test("generator: same seed, same topic; different days differ; avoids recent", () => {
	const a = generatePrompt("2026-01-09");
	assert.deepEqual(generatePrompt("2026-01-09"), a);
	assert.ok(GENRES.includes(a.genre));
	const week = new Set(["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07"].map((d) => generatePrompt(d).topic));
	assert.ok(week.size >= 6);
	const b = generatePrompt("2026-01-09", [a.topic]);
	assert.notEqual(b.topic, a.topic);
	assert.ok(BANK_SIZE > 100);
});

test("generator: a swap changes the genre", () => {
	for (let i = 0; i < 30; i++) {
		const g = generatePrompt(`2026-02-${i}#2`, [], "essay");
		assert.notEqual(g.genre, "essay");
	}
});

test("seeded is in [0,1)", () => {
	const r = seeded("x");
	for (let i = 0; i < 200; i++) {
		const v = r();
		assert.ok(v >= 0 && v < 1);
	}
});

test("waGwa picks the particle by the final consonant", () => {
	assert.equal(waGwa("자유"), "와");
	assert.equal(waGwa("용기"), "와");
	assert.equal(waGwa("공정"), "과");
	assert.equal(waGwa("정직"), "과");
});

test("genreOf takes ids and labels", () => {
	assert.equal(genreOf("opinion"), "opinion");
	assert.equal(genreOf("편지"), "letter");
	assert.equal(genreOf("??"), "essay");
});

test("record round trip", () => {
	const rec = emptyRecord();
	rec.prepMin = 15;
	rec.queue.push({ topic: "버스 정류장의 아침", genre: "scene" });
	const d = newDay("2026-01-09", "기억은 믿을 만한가", "opinion", "builtin");
	d.swapped = "처음 받은 주제";
	d.prepStart = "2026-01-09T21:03:10";
	d.writeStart = "2026-01-09T21:13:00";
	d.piece = "12 Flywheel/글쓰기/02 산출물/2026-01-09 기억";
	d.map = "12 Flywheel/글쓰기/02 산출물/마인드맵/2026-01-09 기억은 믿을 만한가";
	d.notes = [
		{ label: "내 입장", text: "반쯤 믿는다.\n# 이건 제목이 아니다" },
		{ label: "개요", text: "1. 처음\n2. 끝" },
	];
	rec.days.push(newDay("2026-01-08", "10년 전의 나에게", "letter", "ai"), d);
	const text = serializeRecord(rec, new Date(2026, 0, 9));
	assert.match(text, /\\# 이건 제목이 아니다/);
	const back = parseRecord(text);
	assert.equal(back.prepMin, 15);
	assert.equal(back.writeMin, 40);
	assert.deepEqual(back.queue, rec.queue);
	assert.equal(back.days[0].date, "2026-01-09");
	assert.deepEqual(back.days[0], d);
	assert.equal(back.days[1].source, "ai");
	assert.equal(serializeRecord(back, new Date(2026, 0, 9)), text);
});

test("piece link with alias is read", () => {
	const rec = parseRecord("## 2026-01-09\n- topic:: 주제\n- piece:: [[2026-01-09 제목|제목]]\n");
	assert.equal(rec.days[0].piece, "2026-01-09 제목");
});

test("day states, swap, recent, streak", () => {
	const d = newDay("2026-01-09", "t", "essay", "builtin");
	assert.equal(dayState(d), "given");
	assert.ok(canSwap(d));
	d.prepStart = "2026-01-09T10:00";
	assert.equal(dayState(d), "prep");
	assert.ok(canSwap(d));
	d.writeStart = "2026-01-09T10:10";
	assert.equal(dayState(d), "writing");
	assert.ok(!canSwap(d));
	d.done = "2026-01-09T10:50";
	assert.equal(dayState(d), "done");
	const rec = emptyRecord();
	const mk = (date: string, done: boolean) => Object.assign(newDay(date, `t${date}`, "essay", "builtin"), done ? { done: `${date}T10:00` } : {});
	rec.days = [mk("2026-01-09", false), mk("2026-01-08", true), mk("2026-01-07", true), mk("2026-01-05", true)];
	assert.equal(streak(rec, "2026-01-09"), 2);
	rec.days[0].done = "2026-01-09T11:00";
	assert.equal(streak(rec, "2026-01-09"), 3);
	rec.days[1].swapped = "old";
	assert.ok(recentTopics(rec).includes("old"));
});

test("clock and time math", () => {
	assert.equal(clock(605), "10:05");
	assert.equal(clock(-190), "+03:10");
	assert.equal(clock(3725), "1:02:05");
	const start = "2026-01-09T10:00:00";
	assert.equal(secondsLeft(start, 10, stampMs(start) + 60_000), 540);
	assert.equal(secondsLeft(start, 10, stampMs(start) + 660_000), -60);
	assert.equal(spanMin("2026-01-09T10:00", "2026-01-09T10:41:20"), 41);
	assert.equal(spanMin("", "2026-01-09T10:41"), null);
});

test("AI answers are parsed leniently", () => {
	const out = parseAiTopics(
		["1. opinion | 기억은 믿을 만한가", "- 묘사 | 「새벽의 세탁소」", "그냥 문장", "letter | 짧", "essay | 이미 받은 주제", "fiction | 지도에 없는 정류장"].join("\n"),
		["이미 받은 주제"],
	);
	assert.deepEqual(out, [
		{ topic: "기억은 믿을 만한가", genre: "opinion" },
		{ topic: "새벽의 세탁소", genre: "scene" },
		{ topic: "지도에 없는 정류장", genre: "fiction" },
	]);
});

test("a prompt piece carries its topic", () => {
	const text = newPieceText(new Date(2026, 0, 9, 21, 5), "", { topic: "단어 하나로 쓰기: 「틈」", date: "2026-01-09" });
	const p = parsePiece("x.md", "2026-01-09 제목 없음", text);
	assert.equal(p.prompt, "단어 하나로 쓰기: 「틈」");
	assert.equal(parsePiece("y.md", "2026-01-09 a", newPieceText(new Date())).prompt, "");
});

test("map link is read and written after the piece", () => {
	const rec = parseRecord("## 2026-01-09\n- topic:: 주제\n- map:: [[마인드맵/2026-01-09 주제|지도]]\n");
	assert.equal(rec.days[0].map, "마인드맵/2026-01-09 주제");
	assert.equal(rec.days[0].piece, "");
	const text = serializeRecord(rec, new Date(2026, 0, 9));
	assert.match(text, /- map:: \[\[마인드맵\/2026-01-09 주제\]\]/);
	const none = serializeRecord(parseRecord("## 2026-01-09\n- topic:: 주제\n"), new Date(2026, 0, 9));
	assert.doesNotMatch(none, /map::/);
});

test("day mind map: file name and starting text", () => {
	assert.equal(mapFileName({ date: "2026-01-09", topic: "기억은 믿을 만한가?" }), "2026-01-09 기억은 믿을 만한가");
	assert.equal(mapFileName({ date: "2026-01-09", topic: "A/B: #태그 [[링크]]" }), "2026-01-09 A B 태그 링크");
	const long = mapFileName({ date: "2026-01-09", topic: "가".repeat(60) });
	assert.ok(long.endsWith("…") && long.length < 60);
	const text = dayMapText({ date: "2026-01-09", topic: "성실함은: 재능인가" }, new Date(2026, 0, 9));
	assert.ok(isMindmapText(text));
	const { data } = parseFrontmatterText(text);
	assert.equal(data["prompt"], "성실함은: 재능인가");
	assert.equal(String(data["prompt_date"]), "2026-01-09");
	const doc = parseMindmap(text);
	assert.equal(doc.root.topic, "성실함은: 재능인가");
	assert.equal(doc.root.children.length, 0);
});
