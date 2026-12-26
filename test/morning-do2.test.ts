import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkPrompt, parseCheck } from "../src/english/check.ts";
import { blankRight, feelNotes, groupBlank, particleOf, phrasalGroup, phraseRe, shownExamples, verbOf } from "../src/english/group.ts";
import { cardLines, parseDeck, type Card } from "../src/english/model.ts";
import { entryLines, hasNote, noteName, notePath, pieceToday, readLine, withEntry, wroteWord } from "../src/morning/do-model.ts";
import { examplesOf, MORNING_REVIEWS, morningQueue, patternOfDay, reviewsBeyond, stageDone, stagesLeft, stagesOf, STAGES, tipsOf, type EngState } from "../src/morning/eng-model.ts";
import { lessonAfter } from "../src/morning/listen-model.ts";
import { floatHtml, floatMsg, inScript } from "../src/morning/float-page.ts";
import { type EngDay, mergeMorning, type MorningDay } from "../src/morning/model.ts";
import { recordLines, reportOf } from "../src/morning/record.ts";

const TODAY = "2026-12-25";

// ───────────────────────── 글쓰기: 책 · 주제 글 ─────────────────────────

test("the record says which kind of writing and how much", () => {
	assert.equal(pieceToday({ path: "a.md", topic: "주제", start: 100, now: 900 }), 800);
	assert.equal(pieceToday(undefined), 0);
	const d: MorningDay = { log: {}, wrote: { book: "책", start: 1000, now: 1420, title: "1장" }, piece: { path: "글.md", topic: "성실함은  재능인가", start: 0, now: 800 } };
	assert.equal(wroteWord(d), "책 +420자 (「1장」), 주제 글 +800자 (「성실함은 재능인가」)");
	assert.equal(wroteWord({ piece: d.piece }), "주제 글 +800자 (「성실함은 재능인가」)");
	assert.equal(wroteWord({}), "");
	assert.deepEqual(recordLines({ log: {}, piece: d.piece }), ["- 오늘 쓴 주제 글: +800자 (「성실함은 재능인가」)"]);
	assert.deepEqual(recordLines(d), ["- 오늘 쓴 글: +420자 (「1장」)", "- 오늘 쓴 주제 글: +800자 (「성실함은 재능인가」)"], "책과 주제 글은 따로 적힌다");
	const r = reportOf(d);
	assert.deepEqual([r.wrote, r.piece, r.pieceTopic], [420, 800, "성실함은  재능인가"]);
});

// ───────────────────────── 책 읽기: 독서 노트 ─────────────────────────

test("a book's note: one file a book, today's entry on top, other days never touched", () => {
	assert.equal(noteName(" 사피엔스: 유인원에서 / 사이보그까지? "), "사피엔스 유인원에서 사이보그까지");
	assert.equal(notePath("12 Flywheel/책 읽기", "사피엔스"), "12 Flywheel/책 읽기/02 산출물/사피엔스.md");
	assert.equal(notePath("12 Flywheel/책 읽기", "  "), "");
	assert.equal(hasNote({ title: "책", from: 1, to: 11 }), false);
	assert.equal(hasNote({ title: "", from: 1, to: 11, sum: "요약" }), false);
	assert.equal(hasNote({ title: "책", from: 0, to: 0, think: "생각" }), true);

	const r1 = { title: "사피엔스", from: 112, to: 122, sum: "인지 혁명 이야기.\n## 2026-01-01 가짜 제목", think: "나도 그렇다." };
	const first = withEntry(null, r1, "2026-12-24");
	assert.ok(first.startsWith('---\ntype: reading-note\ntitle: "사피엔스"\ncreated: 2026-12-24\nupdated: 2026-12-24\n---\n# 사피엔스\n\n## 2026-12-24 · 112→122쪽 (10쪽)\n\n### 요약\n\n인지 혁명 이야기.\n\\## 2026-01-01 가짜 제목\n\n### 내 생각\n\n나도 그렇다.\n'));
	const second = withEntry(first, { title: "사피엔스", from: 122, to: 135, sum: "농업 혁명." }, TODAY);
	assert.ok(second.indexOf("## 2026-12-25 · 122→135쪽 (13쪽)") < second.indexOf("## 2026-12-24"), "새 날이 위");
	assert.ok(second.includes("updated: 2026-12-25") && second.includes("created: 2026-12-24"));
	const old = first.slice(first.indexOf("## 2026-12-24"));
	assert.ok(second.endsWith(old), "지난 날의 기록은 글자 하나 바뀌지 않는다");
	// the same day again: only its own entry
	const third = withEntry(second, { title: "사피엔스", from: 122, to: 140, sum: "농업 혁명은 덫이었다.", think: "일도 그렇다." }, TODAY);
	assert.ok(third.includes("## 2026-12-25 · 122→140쪽 (18쪽)") && !third.includes("122→135"));
	assert.ok(third.endsWith(old));
	assert.equal(third.split("## 2026-12-25").length, 2);
	assert.equal(withEntry(third, { title: "사피엔스", from: 122, to: 140, sum: "농업 혁명은 덫이었다.", think: "일도 그렇다." }, TODAY), third, "다시 써도 같다");
	// a note the user wrote without any entry keeps its words
	const own = withEntry("# 사피엔스\n\n내가 따로 적은 메모\n", { title: "사피엔스", from: 0, to: 0, think: "생각" }, TODAY);
	assert.ok(own.startsWith("# 사피엔스\n\n내가 따로 적은 메모\n\n## 2026-12-25\n\n### 내 생각\n\n생각\n"));
	assert.deepEqual(entryLines({ title: "책", from: 0, to: 0, sum: " 요약 " }, TODAY), ["## 2026-12-25", "", "### 요약", "", "요약", ""]);
	assert.equal(readLine({ title: "사피엔스", from: 112, to: 122, note: "12 Flywheel/책 읽기/02 산출물/사피엔스.md" }), "《사피엔스》 112→122쪽 (10쪽) · [[12 Flywheel/책 읽기/02 산출물/사피엔스|독서 노트]]");
	assert.equal(readLine({ title: "사피엔스", from: 112, to: 122 }), "《사피엔스》 112→122쪽 (10쪽)");
	assert.deepEqual(recordLines({ log: {}, read: { title: "사피엔스", from: 112, to: 122, sum: "요약", note: "12 Flywheel/책 읽기/02 산출물/사피엔스.md" } }), ["- 읽은 책: 《사피엔스》 112→122쪽 (10쪽) · [[12 Flywheel/책 읽기/02 산출물/사피엔스|독서 노트]]"]);
});

test("the note window's page carries the words safely and only known messages come back", () => {
	const words = { name: "책 읽기 메모", from: "시작 쪽", to: "끝 쪽", page: "쪽", quote: "원문", quoteHint: "붙여 넣기", sum: "요약", think: "내 생각", done: "다 읽었어요", fold: "접기", close: "닫기", saved: "저장됨", noTitle: "책 읽기" };
	const html = floatHtml({ title: "</script><b>", from: "1", to: "", quote: "원문 </script>", sum: "줄1\n줄2 </script>", think: "\u2028", left: 600, goal: 10 }, words);
	assert.equal(html.split("</script>").length, 3, "글 속의 </script>가 페이지를 끊지 않는다");
	assert.ok(html.includes("\\u003c/script>\\u003cb>"));
	assert.equal(JSON.parse(inScript({ a: "<x>\u2028" })).a, "<x>\u2028");
	assert.deepEqual(floatMsg({ t: "text", from: "12", to: "22", sum: "가", think: 5, extra: 1 }), { t: "text", from: "12", to: "22", quote: "", sum: "가", think: "" });
	assert.deepEqual(floatMsg({ t: "fold", on: "yes" }), { t: "fold", on: false });
	assert.deepEqual([floatMsg({ t: "done" }), floatMsg({ t: "run" }), floatMsg(null), floatMsg("text")], [{ t: "done" }, null, null, null]);
});

// ───────────────────────── 영어 ─────────────────────────

const PATTERNS = parseDeck(
	"패턴",
	["## 1. 날마다", "", "- 결국 ~하게 됐어 (card:: E-20261225-1)", "  - I ended up ~ing", "  - 예: I ended up staying home. (결국 집에 있었어.)", "  - 예: We ended up ordering pizza. (결국 피자를 시켰어.)", "  - 팁: 뒤에는 ~ing가 와요.", "- 알고 보니 ~였어 (card:: E-20261225-2)", "  - It turns out ~"].join("\n"),
);
const pv = (n: number, ko: string, en: string, extra = "") => [`- ${ko} (card:: E-20261202-${n})${extra}`, `  - ${en}`, `  - 이미지: ${en}의 그림`, `  - 예: Please ${en} now. (지금 ${ko}.)`, `  - 팁: ${en} 팁`];
const PHRASAL = parseDeck("구동사", [...pv(61, "물러서다", "back off"), ...pv(62, "지지하다", "back someone up"), ...pv(63, "연달아", "back to back"), ...pv(64, "양보하다", "back down"), ...pv(65, "물러나다", "back away"), ...pv(66, "포기하다", "give up"), ...pv(67, "일어나다", "get up"), ...pv(68, "돌려주다", "give back")].join("\n"));
const MINE = parseDeck("내 말", ["- 일이 쌓여 (card:: E-20260212-1) (learned:: 2026-12-02) (step:: 2) (next:: 2026-12-14)", "  - Work piles up.", ...Array.from({ length: 14 }, (_, i) => [`- 문장 ${i} (card:: E-20260301-${i}) (learned:: 2026-12-01) (step:: 0) (next:: 2026-12-2${i % 5})`, `  - Sentence ${i}.`]).flat()].join("\n"));
const CARDS: Card[] = [...MINE, ...PATTERNS, ...PHRASAL];

test("구동사 한 묶음: the same verb from the top of the deck, the same group until it is studied", () => {
	assert.deepEqual([verbOf("back someone up"), particleOf("back someone up"), verbOf("Give (something) back"), particleOf("give in"), particleOf("go")], ["back", "up", "give", "in", ""]);
	const g = phrasalGroup(CARDS, TODAY)!;
	assert.deepEqual([g.key, g.done, g.cards.map((c) => c.back)], ["back", false, ["back off", "back someone up", "back to back", "back down"]]);
	assert.deepEqual(phrasalGroup(CARDS, "2027-01-03")!.cards.map((c) => c.id), g.cards.map((c) => c.id), "날이 바뀌어도 익히기 전에는 같은 묶음");
	// studied: today they are the group, tomorrow the next ones are
	const ids = new Set(g.cards.map((c) => c.id));
	const after = CARDS.map((c) => (ids.has(c.id) ? { ...c, learned: TODAY, step: 0, next: "2026-12-26" } : c));
	assert.deepEqual([phrasalGroup(after, TODAY)!.done, phrasalGroup(after, TODAY)!.cards.length], [true, 4]);
	const next = phrasalGroup(after, "2026-12-26")!;
	// one 「back」 is left: the group is filled with the same particle (give up → get up … away has none), then the next cards
	assert.deepEqual([next.done, next.cards.map((c) => c.back)], [false, ["back away", "give up", "get up"]]);
	const two = phrasalGroup(after.filter((c) => c.back !== "back away"), "2026-12-26")!;
	assert.deepEqual([two.key, two.cards.map((c) => c.back)], ["", ["give up", "give back", "get up"]]);
	assert.equal(phrasalGroup(MINE, TODAY), null);
	// the blank finds the phrase in whatever form the sentence has it
	const card = (back: string, ex: string) => parseDeck("구동사", ["- 뜻 (card:: E-1)", `  - ${back}`, `  - 예: ${ex}`].join("\n"))[0];
	assert.deepEqual(groupBlank(card("back off", "The dog backed off when I raised my voice. (개가 물러섰다.)")), { sentence: "The dog ＿＿＿ when I raised my voice.", answer: "backed off" });
	assert.deepEqual(groupBlank(card("back someone up", "Thanks for backing me up in the meeting. (고마워.)")), { sentence: "Thanks for ＿＿＿ in the meeting.", answer: "backing me up" });
	assert.deepEqual(groupBlank(card("go under", "The company went under last year. (망했다.)")), { sentence: "The company ＿＿＿ last year.", answer: "went under" });
	assert.equal(groupBlank(card("back to back", "They won back to back. (그들은 2연패(연속 우승)했다.)"))!.sentence, "They won ＿＿＿.");
	assert.equal(groupBlank(card("give up", "She never quits. (그만두지 않는다.)")), null);
	assert.equal(phraseRe("go"), null);
	assert.deepEqual([blankRight("Backed off", "backed off", "back off"), blankRight("back off", "backed off", "back off"), blankRight("back down", "backed off", "back off"), blankRight(" ", "x", "y")], [true, true, false, false]);
	assert.deepEqual(feelNotes(g.cards[0]), { feel: ["이미지: back off의 그림"], examples: ["Please back off now. (지금 물러서다.)"], tips: ["back off 팁"] });
});

test("the four parts: what is left, and when each counts as done", () => {
	assert.deepEqual([...STAGES], ["pattern", "phrasal", "listen", "review"]);
	const lessons = [{ id: "aaaaaaaaaaa", title: "A", sec: 60, added: TODAY, note: "a.md" }, { id: "bbbbbbbbbbb", title: "B", sec: 70, added: TODAY, note: "b.md" }];
	const x: EngState = { cards: CARDS, today: TODAY, reviewedToday: 0, lessons, heard: [] };
	assert.equal(morningQueue(CARDS, TODAY, 0, undefined).length, MORNING_REVIEWS, "아침 몫은 10장");
	assert.equal(reviewsBeyond(CARDS, TODAY, 0, undefined), 5);
	assert.equal(morningQueue(CARDS, TODAY, 10, { reviewed: 10 }).length, 0);
	assert.equal(morningQueue(CARDS, TODAY, 10, { reviewed: 10, more: 10 }).length, 10, "「더 하기」는 열 장 더");
	assert.equal(morningQueue(CARDS, TODAY, 6, { reviewed: 2 }).length, 8, "스튜디오에서 한 복습은 아침 몫을 줄이지 않는다");
	assert.deepEqual(stagesLeft(x, undefined), ["pattern", "phrasal", "listen", "review"], "새로 공부할 것이 먼저, 복습은 맨 뒤");
	assert.deepEqual(stagesLeft(x, { skip: ["review", "listen"] }), ["pattern", "phrasal"]);
	assert.deepEqual([patternOfDay(CARDS, TODAY)!.card.back, patternOfDay(CARDS, TODAY)!.done], ["I ended up ~ing", false]);
	const learned = CARDS.map((c) => (c.id === "E-20261225-1" ? { ...c, learned: TODAY, step: 0 } : c));
	assert.equal(stageDone("pattern", { ...x, cards: learned }, undefined), true);
	assert.equal(patternOfDay(learned, "2026-12-26")!.card.back, "It turns out ~", "다음 날은 다음 패턴");
	assert.equal(stageDone("pattern", { ...x, cards: MINE }, undefined), true, "서고가 비면 할 것이 없다");
	assert.deepEqual([stageDone("listen", x, undefined), stageDone("listen", x, { heard: true }), stageDone("listen", { ...x, lessons: [] }, undefined)], [false, true, true]);
	assert.equal(stageDone("listen", { ...x, heard: ["aaaaaaaaaaa", "bbbbbbbbbbb"] }, undefined), true, "교재를 다 들었으면 할 것이 없다");
	assert.deepEqual(examplesOf(PATTERNS[0]), [{ en: "I ended up staying home.", ko: "결국 집에 있었어." }, { en: "We ended up ordering pizza.", ko: "결국 피자를 시켰어." }]);
	assert.deepEqual(tipsOf(PATTERNS[0]), ["뒤에는 ~ing가 와요."]);
});

test("복습 is there only on a day with a card for it", () => {
	const lessons = [{ id: "aaaaaaaaaaa", title: "A", sec: 60, added: TODAY, note: "a.md" }];
	const none: EngState = { cards: [...PATTERNS, ...PHRASAL], today: TODAY, reviewedToday: 0, lessons, heard: [] };
	assert.deepEqual(stagesOf(none, undefined), ["pattern", "phrasal", "listen"]);
	assert.deepEqual(stagesOf({ ...none, reviewedToday: 5 }, undefined), ["pattern", "phrasal", "listen"], "스튜디오에서 다 해 남은 것이 없는 날");
	assert.deepEqual(stagesOf(none, { reviewed: 3 }), ["pattern", "phrasal", "listen", "review"], "여기서 다 마친 복습은 ✓로 남는다");
	assert.equal(stageDone("review", none, { reviewed: 3 }), true);
});

test("a day kept by an earlier version (오늘의 한 문장) still reads", () => {
	const old = { one: "I have to go.", oneCard: "E-20261225-9", skip: ["sentence"], heard: true } as unknown as EngDay;
	const x: EngState = { cards: CARDS, today: TODAY, reviewedToday: 0, lessons: [], heard: [] };
	assert.deepEqual(stagesLeft(x, old), ["pattern", "phrasal", "review"]);
});

test("구동사 cards show examples, holding back the blank's until it is checked", () => {
	const c = parseDeck("구동사", ["- 뜻 (card:: E-1)", "  - give up", "  - 예: I gave up. (포기했어.)", "  - 예: Don't give up (yet). (아직 포기하지 마.)", "  - 예: They won't give up. (그들은 2연패(연속) 중에도 포기 안 해.)"].join("\n"))[0];
	assert.deepEqual(shownExamples(c, false), [{ en: "Don't give up (yet).", ko: "아직 포기하지 마." }, { en: "They won't give up.", ko: "그들은 2연패(연속) 중에도 포기 안 해." }]);
	assert.equal(shownExamples(c, true).length, 3);
	assert.equal(shownExamples({ ...c, notes: ["예: I gave up. (포기했어.)"] }, false).length, 1, "하나뿐이면 그것이라도 보인다");
});

test("「다음 회차로」: the next one not heard, round the list", () => {
	const l = ["a", "b", "c"].map((k) => ({ id: k.repeat(11), title: k, sec: 60, added: TODAY, note: `${k}.md` }));
	const [a, b, c] = l;
	assert.equal(lessonAfter(l, [a.id], a), b);
	assert.equal(lessonAfter(l, [b.id], a), c);
	assert.equal(lessonAfter(l, [b.id], c), a);
	assert.equal(lessonAfter(l, [a.id, b.id, c.id], c), a, "다 들었으면 그다음 것");
	assert.equal(lessonAfter([a], [], a), null);
	assert.equal(lessonAfter(l, [a.id], null), b);
	// gone on to a lesson after the day's was heard: the day stays done
	const x: EngState = { cards: CARDS, today: TODAY, reviewedToday: 0, lessons: l, heard: [a.id] };
	assert.equal(stageDone("listen", x, { heard: true, clip: b.id }), true);
	assert.equal(stageDone("listen", { ...x, heard: l.map((v) => v.id) }, { clip: b.id }), true, "다 들은 뒤 다시 듣는 것은 할 일이 아니다");
});

test("patterns to be added to the deck: whole cards, each with a meaning, a tip and two or three examples", () => {
	const cards = parseDeck("패턴", readFileSync(new URL("../tools/english/patterns-upper.md", import.meta.url), "utf8"));
	assert.ok(cards.length >= 40);
	assert.equal(new Set(cards.map((v) => v.id)).size, cards.length);
	assert.equal(new Set(cards.map((v) => v.back)).size, cards.length);
	for (const v of cards) {
		assert.ok(v.front && v.back && !v.learned, v.id);
		const ex = examplesOf(v);
		assert.ok(ex.length >= 2 && ex.length <= 3 && ex.every((e) => e.ko), v.back);
		assert.equal(tipsOf(v).length, 1, v.back);
	}
});

test("내가 쓴 문장 고치기: the prompt and the answer", () => {
	const p = checkPrompt(["I ended up to stay home.", " I ended  up eating out. "], ["I ended up ~ing"]);
	assert.ok(p.includes("연습하는 표현: I ended up ~ing\n") && p.includes("1. I ended up to stay home.\n2. I ended up eating out.") && p.includes("items는 문장 순서대로 2개"));
	assert.ok(checkPrompt(["x"], []).startsWith("사용자가 쓴 문장:\n"));
	const r = parseCheck({ items: [{ ok: false, fixed: " I ended up staying home. ", ko: "결국 집에 있었어.", note: "ended up 뒤는 ~ing" }, { ok: true, fixed: "", ko: "", note: 3 }] }, ["I ended up to stay home.", "I ended up eating out. "]);
	assert.deepEqual(r, [
		{ mine: "I ended up to stay home.", ok: false, fixed: "I ended up staying home.", ko: "결국 집에 있었어.", note: "ended up 뒤는 ~ing" },
		{ mine: "I ended up eating out.", ok: true, fixed: "I ended up eating out.", ko: "", note: "" },
	]);
	assert.equal(parseCheck({ items: [{ ok: false, fixed: "Same." }] }, ["Same."])[0].ok, true, "고친 것이 같으면 그대로 좋은 것");
	assert.throws(() => parseCheck({ items: [] }, ["a"]));
	assert.throws(() => parseCheck(null, ["a"]));
	assert.ok(cardLines("책 2화를 공개해야 해", "I have to publish episode two.", [], "E-20261225-61", TODAY, "아침 한 문장")[0].endsWith("(from:: 아침 한 문장)"));
});

test("settings keep the ids heard and drop what is not one", () => {
	const m = mergeMorning({ heard: ["aaaaaaaaaaa", "aaaaaaaaaaa", "nope", 3] });
	assert.deepEqual(m.heard, ["aaaaaaaaaaa"]);
	assert.deepEqual(mergeMorning({ heard: ["aaaaaaaaaaa"], badClips: [] }).heard, [], "0.97의 「들은 클립」은 교재가 아니라서 처음부터 다시 센다");
});
