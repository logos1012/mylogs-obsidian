import { test } from "node:test";
import assert from "node:assert/strict";
import {
	addDays,
	answerFields,
	blankOf,
	buildQuiz,
	cardLines,
	insertIntoMine,
	minReviews,
	newCards,
	nextCardId,
	normalizeAnswer,
	parseDeck,
	readSummary,
	reviewQueue,
	setFields,
	stats,
	summaryLine,
	updateCardText,
	upsertSummary,
	type Card,
} from "../src/english/model.ts";

const TODAY = "2026-01-08";

const MINE = `---
type: english-deck
deck: 내 말
---
# 내 말

## 2026-01

- 출근 전에 30분 책 읽는 게 생각보다 어렵네 — 진짜로 (card:: E-20260105-1) (learned:: 2026-01-05) (step:: 1) (next:: 2026-01-08) (from:: 물어보기)
  - Squeezing in 30 minutes of reading before work is harder than I thought — honestly.
  - squeeze in — (바쁜 중에) 끼워 넣다
  - 예: I squeezed in a quick run. (짧게 달리기를 끼워 넣었어.)
- 독서 모임 발제문은 내일 마무리할게 (card:: E-20260106-1) (learned:: 2026-01-06) (step:: 0) (next:: 2026-01-07)
  - I'll wrap up the book club notes tomorrow.
  - wrap up — 마무리하다
- 모임 장소는 내가 알아볼게 (card:: E-20260101-1) (from:: 영어 학습 2026-01-01)
  - I'll look into the venue.
  - look into — 알아보다
- 다 외운 문장 (card:: E-20260101-2) (learned:: 2025-10-01) (step:: 졸업)
  - A sentence I know by heart.
`;

const PV = `# 구동사

## 기초

- 물러서다 (card:: E-20260101-10) (from:: 구동사 사전)
  - back off
  - 예: Back off! You're getting too close. (물러서!)
- 따라가다 (card:: E-20260101-11) (from:: 구동사 사전)
  - keep up with
- 포기하다 (card:: E-20260101-12) (from:: 구동사 사전)
  - give up
- 알아내다 (card:: E-20260101-13) (from:: 구동사 사전)
  - figure out
`;

const PAT = `# 패턴

## P01 열기

- …에 대해 조금 말씀해 주시겠어요? (card:: E-20260101-20) (from:: 패턴집)
  - Could you tell us a little about …?

> 예문
> Could you tell us a little about your club? — 모임에 대해 조금 소개해 주시겠어요?
`;

const all = (): Card[] => [...parseDeck("내 말", MINE), ...parseDeck("패턴", PAT), ...parseDeck("구동사", PV)];

test("parseDeck: 앞면·뒷면·메모, 서고/복습 중/졸업, 앞면 안의 「—」는 그대로", () => {
	const c = parseDeck("내 말", MINE);
	assert.equal(c.length, 4);
	assert.equal(c[0].front, "출근 전에 30분 책 읽는 게 생각보다 어렵네 — 진짜로");
	assert.equal(c[0].back, "Squeezing in 30 minutes of reading before work is harder than I thought — honestly.");
	assert.deepEqual(c[0].notes, ["squeeze in — (바쁜 중에) 끼워 넣다", "예: I squeezed in a quick run. (짧게 달리기를 끼워 넣었어.)"]);
	assert.equal(c[0].step, 1);
	assert.equal(c[0].section, "2026-01");
	assert.equal(c[2].learned, undefined);
	assert.equal(c[3].step, "졸업");
	assert.equal(parseDeck("패턴", PAT)[0].back, "Could you tell us a little about …?");
});

test("복습 간격: 알았음은 한 단계 위(1·3·7·14·30·60), 5단계에서 알았음이면 졸업, 몰랐음은 한 단계 아래", () => {
	assert.deepEqual(answerFields({ step: 0 }, true, TODAY), { step: "1", next: "2026-01-11" });
	assert.deepEqual(answerFields({ step: 1 }, true, TODAY), { step: "2", next: "2026-01-15" });
	assert.deepEqual(answerFields({ step: 4 }, true, TODAY), { step: "5", next: addDays(TODAY, 60) });
	assert.deepEqual(answerFields({ step: 5 }, true, TODAY), { step: "졸업", next: null });
	assert.deepEqual(answerFields({ step: 3 }, false, TODAY), { step: "2", next: "2026-01-15" });
	assert.deepEqual(answerFields({ step: 0 }, false, TODAY), { step: "0", next: "2026-01-09" });
});

test("reviewQueue: 차례가 온 카드만, 오래 밀린 순, 하루 30장에서 이미 본 만큼 뺀다", () => {
	const q = reviewQueue(all(), TODAY, 0);
	assert.deepEqual(q.map((c) => c.id), ["E-20260106-1", "E-20260105-1"]);
	assert.equal(reviewQueue(all(), TODAY, 29).length, 1);
	assert.equal(reviewQueue(all(), TODAY, 30).length, 0);
});

test("newCards: 오늘 배운 카드가 먼저 자리를 채우고, 남은 자리는 서고에서 내 말 → 패턴 → 구동사 돌아가며", () => {
	const r = newCards(all(), TODAY);
	assert.equal(r.learned.length, 0);
	assert.deepEqual(r.candidates.map((c) => c.id), ["E-20260101-1", "E-20260101-20", "E-20260101-10"]);
	const learnedToday = all().map((c) => (c.id === "E-20260105-1" ? { ...c, learned: TODAY } : c));
	const r2 = newCards(learnedToday, TODAY);
	assert.equal(r2.learned.length, 1);
	assert.equal(r2.candidates.length, 2);
	const three = all().map((c, i) => (i < 3 ? { ...c, learned: TODAY } : c));
	assert.equal(newCards(three, TODAY).candidates.length, 0);
});

test("setFields / updateCardText: 앞면은 그대로, 칸 순서 card·learned·step·next·from", () => {
	const line = "- 모임 장소는 내가 알아볼게 (card:: E-1) (from:: x)";
	assert.equal(setFields(line, { learned: TODAY, step: "0", next: "2026-01-09" }), "- 모임 장소는 내가 알아볼게 (card:: E-1) (learned:: 2026-01-08) (step:: 0) (next:: 2026-01-09) (from:: x)");
	assert.equal(setFields("- a (card:: E-1) (step:: 5) (next:: 2026-03-01)", { step: "졸업", next: null }), "- a (card:: E-1) (step:: 졸업)");
	const t = updateCardText(MINE, "E-20260101-1", { learned: TODAY, step: "0", next: "2026-01-09" });
	assert.match(t, /- 모임 장소는 내가 알아볼게 \(card:: E-20260101-1\) \(learned:: 2026-01-08\) \(step:: 0\) \(next:: 2026-01-09\) \(from:: 영어 학습 2026-01-01\)/);
	assert.equal(t.split("\n").length, MINE.split("\n").length);
	assert.throws(() => updateCardText(MINE, "E-없음", { step: "1" }));
});

test("새 카드: id는 그날 순번 다음, 내 말의 그달 칸 끝에(없으면 만든다)", () => {
	assert.equal(nextCardId(all(), "2026-01-01"), "E-20260101-21");
	assert.equal(nextCardId(all(), "2026-02-01"), "E-20260201-1");
	const lines = cardLines("발제문 초안 보냈어", "I sent over the draft.", ["send over — 보내다"], "E-20260108-1", TODAY);
	assert.equal(lines[0], "- 발제문 초안 보냈어 (card:: E-20260108-1) (learned:: 2026-01-08) (step:: 0) (next:: 2026-01-09) (from:: 물어보기)");
	const t = insertIntoMine(MINE, TODAY, lines);
	const cards = parseDeck("내 말", t);
	assert.equal(cards.at(-1)!.id, "E-20260108-1");
	assert.equal(cards.at(-1)!.back, "I sent over the draft.");
	assert.equal(cards.length, 5);
	const feb = insertIntoMine(MINE, "2026-02-03", lines);
	assert.match(feb, /## 2026-02\n\n- 발제문 초안 보냈어/);
});

test("하루 기록 한 줄: 읽고, 있으면 바꾸고, 없으면 날짜 칸에 넣는다", () => {
	const rec = "# 영어 공부 기록 2026-01\n\n### 2026-01-07\n- 단어 몇 개\n\n### 2026-01-09\n- 다음 날\n";
	assert.deepEqual(readSummary(rec, TODAY), { known: 0, unknown: 0 });
	const a = upsertSummary(rec, TODAY, summaryLine({ known: 2, unknown: 1 }, 3));
	assert.match(a, /### 2026-01-08\n- 영어 스튜디오: 복습 3장\(알았음 2 · 몰랐음 1\), 새 카드 3장\n\n### 2026-01-09/);
	assert.deepEqual(readSummary(a, TODAY), { known: 2, unknown: 1 });
	const b = upsertSummary(a, TODAY, summaryLine({ known: 3, unknown: 1 }, 3));
	assert.equal((b.match(/영어 스튜디오:/g) ?? []).length, 1);
	assert.deepEqual(readSummary(b, TODAY), { known: 3, unknown: 1 });
	const c = upsertSummary(rec, "2026-01-07", summaryLine({ known: 1, unknown: 0 }, 0));
	assert.match(c, /### 2026-01-07\n- 단어 몇 개\n- 영어 스튜디오: 복습 1장/);
});

test("minReviews: 「복습 3장」만 숫자로", () => {
	assert.equal(minReviews("복습 3장"), 3);
	assert.equal(minReviews("(채우기 — 바쁜 날 2분 버전)"), null);
	assert.equal(minReviews(undefined), null);
});

test("퀴즈: 빈칸은 문장 속 구동사, 정답 비교는 대소문자·문장부호 무시", () => {
	const c = all();
	assert.deepEqual(blankOf(c.find((x) => x.id === "E-20260106-1")!), { sentence: "I'll ＿＿＿ the book club notes tomorrow.", answer: "wrap up" });
	assert.deepEqual(blankOf(c.find((x) => x.id === "E-20260101-10")!), { sentence: "Back off! You're getting too close.".replace("Back off", "＿＿＿"), answer: "Back off" });
	assert.equal(blankOf(c.find((x) => x.id === "E-20260101-11")!), null);
	assert.equal(normalizeAnswer("  Wrap UP! "), "wrap up");
});

test("buildQuiz: 배운 카드에서 먼저, 모자라면 서고로 채우고, 4지선다 보기에는 정답이 하나", () => {
	let seed = 1;
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
	const qs = buildQuiz(all(), 5, rnd);
	assert.equal(qs.length, 5);
	const studied = all().filter((x) => x.learned).map((x) => x.id);
	for (const id of studied) assert.ok(qs.some((q) => q.card.id === id), `배운 카드 ${id}가 나와야 한다`);
	for (const q of qs) {
		if (q.kind === "choice") {
			assert.equal(q.options!.length, 4);
			assert.equal(q.options!.filter((o) => o === q.card.back).length, 1);
		}
		if (q.kind === "blank") assert.ok(q.sentence!.includes("＿＿＿") && q.answer);
	}
	assert.equal(new Set(qs.map((q) => q.card.id)).size, 5);
});

test("stats: 서고·복습 중·졸업·오늘 차례", () => {
	const s = stats(all(), TODAY);
	assert.deepEqual({ library: s.library, studying: s.studying, graduated: s.graduated, due: s.due }, { library: 6, studying: 2, graduated: 1, due: 2 });
});

test("parseDeck: 같은 ## 아래 인용(예문·팁)은 그 칸의 카드에 붙는다 — 서고에서 카드를 펼치면 보인다", () => {
	const p = parseDeck("패턴", PAT)[0];
	assert.deepEqual(p.sectionNotes, ["예문", "Could you tell us a little about your club? — 모임에 대해 조금 소개해 주시겠어요?"]);
	assert.deepEqual(parseDeck("내 말", MINE)[0].sectionNotes, []);
});
