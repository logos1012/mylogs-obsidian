import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	addDraftPosts,
	applyConversion,
	BANNED_QUESTION,
	cleanQuestion,
	convertedPostText,
	convertReply,
	CONVERT_GROUPS,
	draftFileText,
	draftLink,
	draftsOfWeek,
	existingFor,
	guessKind,
	isoWeekKey,
	linkHits,
	linkStem,
	mondayOfIso,
	mondayOfWeekKey,
	newsletterPostText,
	newsletterReply,
	newsletterStem,
	normalizeQuestions,
	ownedHash,
	parseDraft,
	pickQuestions,
	postLink,
	postWasEdited,
	promptDraft,
	promptQuestions,
	provisionalTitle,
	Q3,
	questionProblem,
	questionsReply,
	removeDraftPost,
	setDraftBody,
	setDraftFields,
	setDraftQuestions,
	type StudioDraft,
	targetById,
	threadParts,
	uniquePath,
	weekdaysOf,
} from "../src/studio/draft.ts";
import { MAP_SYSTEM, mapDraftFileText, mapOutline, needsCheck, paragraphInsert, paragraphs, plainBody, promptConvert, promptMapDraft, setDraftAi, setDraftMaterial } from "../src/studio/draft.ts";
import { newMindmapText } from "../src/mindmap/model.ts";
import { canSend, channelByKey, CHANNELS, FORMATS, NO_INTAKE_NOTE, parsePost, postProblems, readFm, threadsTextLength } from "../src/studio/model.ts";

// Fictional data only (김하루, 루트 AGENTS 「5」 15).
const ROOT = "12 Flywheel/글쓰기";
const DRAFT = `${ROOT}/02 산출물/원고/2026-01-14 아침 30분 독서 한 달.md`;
const AGENTS_EXAMPLE = `---
type: studio-draft
date: 2026-01-14
kind: 실험형
step: 고치기
posts: ["[[02 산출물/스레드/2026-01-14 아침 30분 독서 한 달|스레드]]"]
---

## 던진 말
출근 전에 30분 책 읽기를 한 달 해 봤는데 생각보다 달라진 게 있어

## 질문
### 출근 전에 30분이 어디 있어? (by:: AI)
알람을 30분 당겼어. 첫 주는 졸렸는데 둘째 주부터 괜찮았어

### 책 읽는다고 일이 달라져? (by:: AI)
회의에서 할 말이 생겼어

### 그래서 이게 내 삶과 무슨 관계지? (by:: 고정)
하루를 남이 아니라 내가 먼저 여는 느낌

## 원고
알람을 30분 당겼다.

하루를 남이 아니라 내가 먼저 연다.
`;

// ───────────────────────── 원고 file ─────────────────────────

test("원고: the AGENTS 「3-5」 example parses (던진 말 · 질문 + 답 · by · 원고 · posts)", () => {
	const d = parseDraft(DRAFT, AGENTS_EXAMPLE);
	assert.equal(d.date, "2026-01-14");
	assert.equal(d.title, "아침 30분 독서 한 달");
	assert.equal(d.kind, "실험형");
	assert.equal(d.step, "고치기");
	assert.deepEqual(d.posts, ["[[02 산출물/스레드/2026-01-14 아침 30분 독서 한 달|스레드]]"]);
	assert.equal(d.thrown, "출근 전에 30분 책 읽기를 한 달 해 봤는데 생각보다 달라진 게 있어");
	assert.deepEqual(
		d.questions.map((q) => [q.text, q.by, q.answer]),
		[
			["출근 전에 30분이 어디 있어?", "AI", "알람을 30분 당겼어. 첫 주는 졸렸는데 둘째 주부터 괜찮았어"],
			["책 읽는다고 일이 달라져?", "AI", "회의에서 할 말이 생겼어"],
			[Q3, "고정", "하루를 남이 아니라 내가 먼저 여는 느낌"],
		],
	);
	assert.equal(d.body, "알람을 30분 당겼다.\n\n하루를 남이 아니라 내가 먼저 연다.");
});

test("원고: format → parse round trip, and every setter keeps the rest of the file", () => {
	const text = draftFileText({
		date: "2026-01-14",
		kind: "실험형",
		step: "고치기",
		thrown: "출근 전에 30분 책 읽기를 한 달 해 봤는데\n## 이 줄은 제목처럼 보이지만 사용자 말",
		questions: [
			{ text: "출근 전에 30분이 어디 있어?", by: "AI", answer: "알람을 30분 당겼어\n### 이것도 답의 한 줄" },
			{ text: "책 읽는다고 일이 달라져?", by: "AI", answer: "" },
			{ text: Q3, by: "고정", answer: "하루를 내가 먼저 여는 느낌" },
		],
		body: "첫 문단\n\n## 둘째 문단처럼 보이는 줄\n\n---\n\n타래 둘째",
		posts: [],
	});
	assert.match(text, /^---\ntype: studio-draft\ndate: 2026-01-14\nkind: 실험형\nstep: 고치기\nposts: \[\]\n---\n\n## 던진 말\n/);
	assert.match(text, /\n### 출근 전에 30분이 어디 있어\? \(by:: AI\)\n/);
	assert.match(text, /\n### 그래서 이게 내 삶과 무슨 관계지\? \(by:: 고정\)\n/);
	const d = parseDraft(DRAFT, text);
	assert.equal(d.thrown, "출근 전에 30분 책 읽기를 한 달 해 봤는데\n## 이 줄은 제목처럼 보이지만 사용자 말");
	assert.equal(d.questions[0].answer, "알람을 30분 당겼어\n### 이것도 답의 한 줄");
	assert.equal(d.questions[1].answer, "");
	assert.equal(d.body, "첫 문단\n\n## 둘째 문단처럼 보이는 줄\n\n---\n\n타래 둘째");
	// the file written again is the same file
	assert.equal(draftFileText({ date: d.date, kind: d.kind, step: d.step, thrown: d.thrown, questions: d.questions, body: d.body, posts: d.posts }), text);

	const qs = setDraftQuestions(text, [{ text: "출근 전에 30분이 어디 있어?", by: "나", answer: "새 답" }]);
	const dq = parseDraft(DRAFT, qs);
	assert.deepEqual(dq.questions.map((q) => [q.text, q.by]), [["출근 전에 30분이 어디 있어?", "나"], [Q3, "고정"]]);
	assert.equal(dq.thrown, d.thrown);
	assert.equal(dq.body, d.body);
	const b = parseDraft(DRAFT, setDraftBody(text, "고친 원고"));
	assert.equal(b.body, "고친 원고");
	assert.equal(b.questions.length, 3);
	const st = parseDraft(DRAFT, setDraftFields(text, { step: "완료" }));
	assert.equal(st.step, "완료");
	assert.equal(st.body, d.body);
});

test("원고: posts links are added once and removed when the post is deleted", () => {
	const link = postLink(ROOT, `${ROOT}/02 산출물/링크드인/2026-01-14 아침 30분 독서 한 달.md`, "링크드인");
	assert.equal(link, "[[02 산출물/링크드인/2026-01-14 아침 30분 독서 한 달|링크드인]]");
	const once = addDraftPosts(AGENTS_EXAMPLE, [link]);
	const twice = addDraftPosts(once, [link, "[[02 산출물/스레드/2026-01-14 아침 30분 독서 한 달|스레드]]"]);
	assert.equal(twice, once);
	assert.deepEqual(parseDraft(DRAFT, twice).posts, ["[[02 산출물/스레드/2026-01-14 아침 30분 독서 한 달|스레드]]", link]);
	const back = removeDraftPost(twice, `${ROOT}/02 산출물/링크드인/2026-01-14 아침 30분 독서 한 달.md`);
	assert.deepEqual(parseDraft(DRAFT, back).posts, ["[[02 산출물/스레드/2026-01-14 아침 30분 독서 한 달|스레드]]"]);
});

test("원고: questions keep 질문 3 fixed, last, exactly once; at most two others", () => {
	const qs = normalizeQuestions([
		{ text: Q3, by: "AI", answer: "답 3" },
		{ text: "하나", by: "AI", answer: "" },
		{ text: "둘", by: "나", answer: "" },
		{ text: "셋", by: "AI", answer: "" },
	]);
	assert.deepEqual(qs.map((q) => [q.text, q.by, q.answer]), [["하나", "AI", ""], ["둘", "나", ""], [Q3, "고정", "답 3"]]);
	assert.deepEqual(normalizeQuestions([]).map((q) => [q.text, q.by]), [[Q3, "고정"]]);
	// a missing step is read from what is in the file
	assert.equal(parseDraft(DRAFT, "## 던진 말\n뭔가\n\n## 질문\n### 왜? (by:: AI)\n답\n").step, "답");
	assert.equal(parseDraft(DRAFT, "## 던진 말\n뭔가\n").step, "질문");
});

test("원고: provisional title, 유형 guess, unique file names (같은 날 같은 제목 → ` 2`)", () => {
	assert.equal(provisionalTitle("출근 전에 30분 책 읽기를 한 달 해 봤는데 생각보다 달라진 게 있어"), "출근 전에 30분 책 읽기를 한 달 해");
	assert.equal(provisionalTitle("짧은 말: 이건 / 제목"), "짧은 말 이건 제목");
	assert.equal(guessKind("아침 30분 독서를 한 달 해 봤다"), "실험형");
	assert.equal(guessKind("오늘 본 기사에서 AI 비서가 회의록을 다 쓴다더라"), "반응형");
	const taken = new Set(["d/2026-01-14 제목.md", "d/2026-01-14 제목 2.md"]);
	assert.equal(uniquePath("d", "2026-01-14 제목", (p) => taken.has(p)), "d/2026-01-14 제목 3.md");
	assert.equal(uniquePath("d", "2026-01-15 제목", (p) => taken.has(p)), "d/2026-01-15 제목.md");
});

// ───────────────────────── question guard ─────────────────────────

test("질문 guard: 사례·경험 requests and abstract questions are rejected; labels stripped; 질문 3 never generated", () => {
	for (const bad of ["그 경험을 들려줄 수 있어?", "구체적인 사례가 있어?", "이게 어떤 의미가 있나요?", "어떻게 생각하세요?", "예를 들어 줄래?", "에피소드 하나만 말해 줘"]) {
		assert.ok(questionProblem(bad), `should be rejected: ${bad}`);
	}
	assert.equal(questionProblem(Q3), "질문 3과 같음");
	assert.equal(questionProblem("출근 전에 30분이 어디 있어?"), "");
	assert.equal(cleanQuestion("회의적인 사람: 그게 진짜 돼?"), "그게 진짜 돼?");
	assert.equal(cleanQuestion("(실무자) 툴 값은 누가 내?"), "툴 값은 누가 내?");
	assert.equal(cleanQuestion("1. \"출근 전에 30분이 어디 있어?\""), "출근 전에 30분이 어디 있어?");
	assert.equal(cleanQuestion("책 읽는다고 일이 달라져? (바쁜 사람)"), "책 읽는다고 일이 달라져?");
	const picked = pickQuestions(
		[
			"회의적인 사람: 그게 진짜 돼?",
			"그 경험을 들려줄 수 있어?",
			Q3,
			"이게 어떤 의미가 있나요?",
			"그게 진짜 돼?",
			{ persona: "실무자", question: "툴 값은 누가 내?" },
			"하나 더?",
		],
		["버린 질문이야?"],
		2,
	);
	assert.deepEqual(picked, ["그게 진짜 돼?", "툴 값은 누가 내?"]);
	assert.deepEqual(pickQuestions(["버린 질문이야?", "새 질문이야?"], ["버린 질문이야?"], 1), ["새 질문이야?"]);
	assert.deepEqual(pickQuestions("not a list"), []);
	for (const b of BANNED_QUESTION) assert.ok(b.why);
	const r = questionsReply({ kind: "실험형", title: "아침 30분: 독서", questions: ["어떤 의미가 있나요?", "출근 전에 30분이 어디 있어?"] }, [], 2);
	assert.deepEqual(r, { kind: "실험형", title: "아침 30분 독서", questions: ["출근 전에 30분이 어디 있어?"] });
	assert.equal(questionsReply({ kind: "기타" }, [], 2).kind, "");
});

test("질문 prompt (PRD 「6」 1): reader's concrete doubts in their voice, no 사례·경험, no labels, q3 not generated", () => {
	const p = promptQuestions({ thrown: "아침 30분 독서를 한 달 해 봤다", kind: "", avoid: ["버린 질문?"], count: 2 });
	assert.match(p, /30~40대 직장인이 실제로 던질 구체적인 의문/);
	assert.match(p, /말투 그대로 한 문장/);
	assert.match(p, /사례·경험·예시를 청하는 질문/);
	assert.match(p, /독자 유형 라벨/);
	assert.match(p, /어떤 의미가 있나요/);
	assert.ok(p.includes(`"${Q3}"는 따로 붙으니 만들지 않는다`));
	assert.match(p, /버린 질문\?/);
	assert.match(p, /"kind".*"title".*"questions"/);
	assert.doesNotMatch(p, /회의적인 사람, 처음 듣는 사람/);
	const one = promptQuestions({ thrown: "x", kind: "반응형", avoid: [], count: 1 });
	assert.match(one, /질문 하나를 새로/);
	assert.match(one, /JSON: \{"questions": \["질문"\]\}/);
});

test("초안 prompt (PRD 「6」 2): only 던진 말 + 답, no invented facts, last paragraph = 질문 3, ~500자", () => {
	const d = parseDraft(DRAFT, AGENTS_EXAMPLE);
	const p = promptDraft({ thrown: d.thrown, kind: d.kind, questions: d.questions });
	assert.match(p, /재료는 던진 말과 답뿐/);
	assert.match(p, /답에 없는 사실·사례·숫자/);
	assert.match(p, /마지막 문단은 질문 3의 답/);
	assert.match(p, /500자 안팎/);
	assert.match(p, /실험형 = 가설 → 기간 → 변화 → 다음/);
	assert.match(p, /회의에서 할 말이 생겼어/);
	assert.doesNotMatch(p, /지금 원고/);
	const re = promptDraft({ thrown: d.thrown, kind: d.kind, questions: d.questions, current: d.body, request: "더 짧게" });
	assert.match(re, /지금 원고:/);
	assert.match(re, /사용자의 요청: 더 짧게/);
});

// ───────────────────────── 채널로 ─────────────────────────

const D: StudioDraft = { ...parseDraft(DRAFT, AGENTS_EXAMPLE) };
const FROM = draftLink(ROOT, DRAFT);

test("채널로: links — from is `[[02 산출물/원고/…]]`, hits by vault path, element path, or bare name", () => {
	assert.equal(FROM, "[[02 산출물/원고/2026-01-14 아침 30분 독서 한 달]]");
	assert.equal(linkStem("[[a/b|x]]"), "a/b");
	assert.equal(linkStem("[[a/b#^c]]"), "a/b");
	assert.ok(linkHits(FROM, DRAFT));
	assert.ok(linkHits("[[2026-01-14 아침 30분 독서 한 달]]", DRAFT));
	assert.ok(linkHits(`[[${DRAFT.replace(/\.md$/, "")}]]`, DRAFT));
	assert.ok(!linkHits("[[02 산출물/원고/2026-01-14 아침 30분]]", DRAFT));
	assert.ok(!linkHits("[[]]", DRAFT));
});

test("채널로: each target makes the post AGENTS 「3-5」 describes (channel · format · stage 초안 · from · sections)", () => {
	const th = parsePost(`${ROOT}/02 산출물/스레드/2026-01-14 아침 30분 독서 한 달.md`, convertedPostText(targetById("th")!, "C-20260114-01", FROM, { parts: threadParts(D.body) }), channelByKey("th"));
	assert.equal(th.stage, "초안");
	assert.equal(th.format, "타래");
	assert.deepEqual(th.from, [FROM]);
	assert.equal(th.id, "C-20260114-01");
	assert.deepEqual(th.parts.map((p) => p.text), [D.body]);

	const li = convertedPostText(targetById("li")!, "C-20260114-02", FROM, { text: "후킹 한 줄\n\n본문" });
	assert.match(li, /\nchannel: 링크드인\nformat: 글만\nstage: 초안\nfrom: \["\[\[02 산출물\/원고\/2026-01-14 아침 30분 독서 한 달\]\]"\]\n/);
	assert.match(li, /## 본문\n\n후킹 한 줄\n\n본문\n/);

	const card = convertedPostText(targetById("card")!, "C-20260114-03", FROM, { cards: ["첫 장", "둘째 장", "끝 장"], caption: "캡션", hashtags: ["아침루틴", "독서"] });
	const cp = parsePost(`${ROOT}/02 산출물/인스타그램/x.md`, card, channelByKey("ig"));
	assert.equal(cp.format, "캐러셀");
	assert.equal(cp.text, "캡션");
	assert.deepEqual(cp.hashtags, ["아침루틴", "독서"]);
	assert.equal(cp.sections["카드"], "1. 첫 장\n2. 둘째 장\n3. 끝 장");
	assert.equal(cp.ratio, "4:5");

	const script = ["[화면: 새벽 책상, 손이 알람을 끈다]", "출근 전 30분, 어디서 났을까?"];
	const reel = parsePost(`${ROOT}/02 산출물/인스타그램/y.md`, convertedPostText(targetById("reel")!, "C-20260114-04", FROM, { script, caption: "릴스 캡션", hashtags: ["루틴"] }), channelByKey("ig"));
	assert.equal(reel.format, "릴스");
	assert.equal(reel.sections["대본"], script.join("\n\n"));
	assert.equal(reel.sections["카드"], undefined);
	const short = parsePost(`${ROOT}/02 산출물/유튜브/z.md`, convertedPostText(targetById("short")!, "C-20260114-05", FROM, { script, caption: "설명", hashtags: ["루틴"] }), channelByKey("yt"));
	assert.equal(short.channel.name, "유튜브");
	assert.equal(short.format, "쇼츠");
	assert.equal(short.text, script.join("\n\n"));
	assert.equal(short.sections["설명"], "설명\n\n#루틴");
	// 릴스·쇼츠 is one checkbox, two files
	assert.deepEqual(CONVERT_GROUPS.find((g) => g.id === "reel")!.targets, ["reel", "short"]);
});

test("채널로: 스레드 is the 원고 as it is — split at --- and past 500, never cut mid-paragraph when it fits", () => {
	assert.deepEqual(threadParts("하나\n\n---\n\n둘"), ["하나", "둘"]);
	assert.deepEqual(threadParts("하나\n---\n둘\n***\n셋"), ["하나", "둘", "셋"]);
	const para = "가".repeat(300);
	const parts = threadParts(`${para}\n\n${para}\n\n${para}`);
	assert.equal(parts.length, 3);
	assert.ok(parts.every((p) => threadsTextLength(p) <= 500));
	const long = threadParts("나".repeat(1200));
	assert.ok(long.length >= 3 && long.every((p) => threadsTextLength(p) <= 500));
	assert.equal(long.join(""), "나".repeat(1200));
	assert.deepEqual(threadParts(""), [""]);
});

test("채널로: re-convert finds the earlier post (same 원고 · channel · format) and knows when the user edited it", () => {
	const mk = (ch: "th" | "ig" | "li", format: string, from: string[], path: string) => ({ path, from, channel: { key: ch }, format });
	const posts = [
		mk("th", "타래", [FROM], "a.md"),
		mk("ig", "캐러셀", [FROM], "b.md"),
		mk("ig", "릴스", ["[[02 산출물/원고/2026-01-15 다른 원고]]"], "c.md"),
		mk("li", "이미지", ["[[2026-01-14 아침 30분 독서 한 달]]"], "d.md"),
	];
	assert.deepEqual(existingFor(posts, DRAFT, targetById("th")!).map((p) => p.path), ["a.md"]);
	assert.deepEqual(existingFor(posts, DRAFT, targetById("card")!).map((p) => p.path), ["b.md"]);
	assert.deepEqual(existingFor(posts, DRAFT, targetById("reel")!), []);
	assert.deepEqual(existingFor(posts, DRAFT, targetById("li")!).map((p) => p.path), ["d.md"]);

	const ig = channelByKey("ig");
	const path = `${ROOT}/02 산출물/인스타그램/2026-01-14 아침.md`;
	const made = convertedPostText(targetById("card")!, "C-20260114-03", FROM, { cards: ["a", "b"], caption: "캡션", hashtags: ["x"] });
	const h = ownedHash(path, made, ig);
	assert.equal(postWasEdited("초안", h, h), false);
	// whitespace only is not an edit
	assert.equal(ownedHash(path, made.replace("캡션", "캡션  "), ig), h);
	assert.equal(postWasEdited("초안", ownedHash(path, made.replace("캡션", "고친 캡션"), ig), h), true);
	assert.equal(postWasEdited("다듬기", h, h), true);
	assert.equal(postWasEdited("초안", h, undefined), true);
	// 덮어쓰기 keeps id · media and sets 초안 again
	const edited = made.replace("stage: 초안", "stage: 다듬기").replace("media:", "media:").replace(/^id: .*$/m, "id: C-20260114-03\nmedia: [\"https://x/1.png\"]");
	const over = parsePost(path, applyConversion(edited, targetById("card")!, { cards: ["새 장"], caption: "새 캡션", hashtags: [] }), ig);
	assert.equal(over.id, "C-20260114-03");
	assert.equal(over.stage, "초안");
	assert.deepEqual(over.media, ["https://x/1.png"]);
	assert.equal(over.text, "새 캡션");
	assert.deepEqual(over.hashtags, []);
	assert.equal(over.sections["카드"], "1. 새 장");
});

test("채널로: AI replies are cleaned (cards numbering, ≤5 hashtags without #) and empty ones are refused", () => {
	const r = convertReply(
		{ card: { cards: ["1. 첫 장", "2) 둘째"], caption: " 캡션 ", hashtags: ["#a", "b", "c", "d", "e", "f", "#a"] }, li: { body: "본문" } },
		["th", "card", "li"],
	);
	assert.deepEqual(r.card, { cards: ["첫 장", "둘째"], caption: "캡션", hashtags: ["a", "b", "c", "d", "e"] });
	assert.deepEqual(r.li, { text: "본문" });
	assert.equal(r.th, undefined);
	assert.throws(() => convertReply({ reel: { script: [] } }, ["reel"]), /릴스/);
});

// ───────────────────────── channels ─────────────────────────

test("channels: 유튜브 · 뉴스레터 exist with their formats, and have no 예약 보내기 (only 「발행했어요…」)", () => {
	assert.deepEqual(CHANNELS.map((c) => c.name), ["링크드인", "스레드", "인스타그램", "유튜브", "뉴스레터"]);
	assert.deepEqual(FORMATS.yt, ["쇼츠", "롱폼"]);
	assert.deepEqual(FORMATS.nl, ["주간"]);
	assert.ok(canSend("li") && canSend("th") && canSend("ig"));
	assert.ok(!canSend("yt") && !canSend("nl"));
	const nl = parsePost(`${ROOT}/02 산출물/뉴스레터/2026-W03 이번 주 아침.md`, newsletterPostText("C-20260116-01", [FROM], "### 제목\n본문"), channelByKey("nl"));
	assert.deepEqual(postProblems({ ...nl, scheduled: "2026-01-16 08:00" }), [{ level: "block", text: NO_INTAKE_NOTE }]);
});

// ───────────────────────── 뉴스레터 week ─────────────────────────

test("뉴스레터: ISO week keys (Thursday rule) and Mon–Fri days", () => {
	assert.equal(isoWeekKey("2026-01-01"), "2026-W01"); // Thursday
	assert.equal(isoWeekKey("2025-12-29"), "2026-W01"); // Monday of that week
	assert.equal(isoWeekKey("2027-01-01"), "2026-W53"); // Friday, 53-week year
	assert.equal(isoWeekKey("2024-12-30"), "2025-W01");
	assert.equal(isoWeekKey("2026-12-01"), "2026-W49");
	assert.equal(isoWeekKey("2026-12-06"), "2026-W49"); // Sunday stays in its week
	assert.equal(mondayOfIso("2026-12-06"), "2026-11-30");
	assert.equal(mondayOfWeekKey("2026-W49"), "2026-11-30");
	assert.equal(mondayOfWeekKey("2026-W01"), "2025-12-29");
	assert.equal(mondayOfWeekKey("2026-W53"), "2026-12-28");
	assert.deepEqual(weekdaysOf("2026-12-06"), ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
	assert.throws(() => mondayOfWeekKey("2026-49"), /주 표기/);
});

test("뉴스레터: that week's 원고 only (Mon–Fri, oldest first), file name `YYYY-Www 제목`, from = every 원고", () => {
	const mk = (date: string, title: string): StudioDraft => ({ path: `${ROOT}/02 산출물/원고/${date} ${title}.md`, date, title, kind: "", step: "완료", posts: [], thrown: "", questions: [], body: "x", mapped: false, map: "", material: "", ai: "" });
	const drafts = [mk("2026-12-04", "금"), mk("2026-11-30", "월"), mk("2026-12-05", "토"), mk("2026-11-28", "지난주 토"), mk("2026-12-07", "다음 주 월"), mk("2026-11-30", "월 둘째"), mk("2026-12-02", "수")];
	assert.deepEqual(draftsOfWeek(drafts, "2026-12-01").map((x) => x.title), ["월 둘째", "월", "수", "금"]);
	assert.deepEqual(draftsOfWeek(drafts, "2026-12-06").map((x) => x.title), ["월 둘째", "월", "수", "금"]);
	assert.equal(newsletterStem("2026-W49", "이번 주: 아침"), "2026-W49 이번 주 아침");
	const text = newsletterPostText("C-20261204-01", draftsOfWeek(drafts, "2026-12-01").map((x) => draftLink(ROOT, x.path)), "### 월\n본문");
	const fm = readFm(text);
	assert.equal(fm.channel, "뉴스레터");
	assert.equal(fm.format, "주간");
	assert.equal(fm.stage, "초안");
	assert.equal((fm.from as string[]).length, 4);
	const p = parsePost(`${ROOT}/02 산출물/뉴스레터/2026-W49 이번 주 아침.md`, text, channelByKey("nl"));
	assert.equal(p.week, "2026-W49");
	assert.equal(p.title, "이번 주 아침");
	assert.equal(p.date, "");
	assert.equal(p.text, "### 월\n본문");
	assert.deepEqual(newsletterReply({ title: "제목", body: "## 큰 제목\n본문" }), { title: "제목", body: "### 큰 제목\n본문" });
	assert.throws(() => newsletterReply({ body: "" }), /엮지 못했어요/);
});

// ───────────────────────── no automatic scanning ─────────────────────────

test("스튜디오 v5 no longer scans sources by itself: no 후보 scan, 소스 tab, 기간, 글감으로, or 글 증폭 entry", () => {
	const here = dirname(fileURLToPath(import.meta.url));
	const src = (f: string) => readFileSync(join(here, "../src/studio", f), "utf8");
	const view = src("view.ts");
	const store = src("store.ts");
	const dview = src("draft-view.ts");
	for (const [name, code] of [["view.ts", view], ["store.ts", store], ["draft-view.ts", dview]] as const) {
		for (const gone of ["scanCandidates", "candidatesOf(", "studioDays", "pickCandidate", "saveSources", "addManualGlgam", "AmpScreen", "openAmp"]) {
			assert.ok(!code.includes(gone), `${name} still uses ${gone}`);
		}
	}
	assert.ok(!/글감으로/.test(view));
	assert.ok(!/＋ 소스/.test(view));
	assert.ok(!/"글 증폭"/.test(view));
	assert.ok(!/\["glgam"|\["src"/.test(view));
	// opening the studio only reads its own files (posts · 원고 · old 글감 · 채널 전략)
	assert.ok(!/getMarkdownFiles\(\)/.test(store));
});

// ───────── 0.78: 주제 → 마인드맵 → AI 초안 | 내 글 ─────────

const MAP_LINK = "[[12 Flywheel/글쓰기/02 산출물/마인드맵/2026-01-14 바쁜데 왜 제자리일까]]";
const NEW = mapDraftFileText({ date: "2026-01-14", kind: "통찰", map: MAP_LINK, material: "https://example.com/a\n# 제목처럼 보이는 줄" });

test("새 글: 마인드맵 링크 · 자료가 남고 AI 초안과 내 글은 비어 있다", () => {
	const d = parseDraft(DRAFT, NEW);
	assert.deepEqual([d.mapped, d.kind, d.step, d.map, d.ai, d.body], [true, "통찰", "마인드맵", MAP_LINK, "", ""]);
	assert.equal(d.material, "https://example.com/a\n# 제목처럼 보이는 줄");
	assert.equal(readFm(NEW).map, MAP_LINK);
});

test("AI 초안을 다시 써도 내 글은 그대로, 내 글을 고쳐도 AI 초안은 그대로", () => {
	let t = setDraftAi(NEW, "첫 초안\n\n## 제목 같은 줄");
	t = setDraftBody(t, "내가 쓴 글");
	t = setDraftAi(t, "둘째 초안");
	t = setDraftMaterial(t, "");
	const d = parseDraft(DRAFT, t);
	assert.deepEqual([d.ai, d.body, d.material], ["둘째 초안", "내가 쓴 글", ""]);
});

test("옛 원고는 옛 방식 그대로 읽힌다", () => {
	const d = parseDraft(DRAFT, AGENTS_EXAMPLE);
	assert.equal(d.mapped, false);
	assert.equal(d.step, "고치기");
});

test("마인드맵 가지 → 들여쓴 목록", () => {
	const m = mapOutline(`${newMindmapText("바쁜데 왜 제자리일까", new Date(2026, 0, 14)).trimEnd()}\n- 할 일은 줄지 않는다\n  - 남의 일이 먼저\n- 멈추는 시간\n`);
	assert.deepEqual(m, { topic: "바쁜데 왜 제자리일까", outline: "- 할 일은 줄지 않는다\n  - 남의 일이 먼저\n- 멈추는 시간", count: 3 });
	assert.equal(mapOutline(newMindmapText("빈 것", new Date(2026, 0, 14))).count, 0);
});

test("정리 prompt: 재료만 쓰고, 링크가 있을 때만 그 링크를 연다", () => {
	const base = { topic: "주제", kind: "소개", outline: "- 가지", questions: [], material: "" };
	assert.match(MAP_SYSTEM, /만들지 않는다/);
	assert.doesNotMatch(promptMapDraft(base), /링크만 열어/);
	const p = promptMapDraft({ ...base, material: "https://example.com", current: "지난 글", request: "더 짧게" });
	assert.match(p, /링크만 열어/);
	assert.match(p, /더 짧게/);
});

test("문단 가져오기: 문장 가운데가 아니라 커서가 있는 문단 뒤에 들어간다", () => {
	const put = (t: string, at: number | null, p: string) => {
		const r = paragraphInsert(t, at, p);
		return t.slice(0, r.at) + r.insert + t.slice(r.at);
	};
	assert.equal(put("", null, "가"), "가");
	assert.equal(put("하나", null, "가"), "하나\n\n가");
	assert.equal(put("하나\n", null, "가"), "하나\n\n가");
	assert.equal(put("하나 둘\n\n셋", 1, "가"), "하나 둘\n\n가\n\n셋");
	assert.deepEqual(paragraphs("가\n나\n\n\n다\n"), ["가\n나", "다"]);
});

test("링크드인은 내 글 그대로, [확인 필요]는 센다, 질문 답이 없으면 마지막 문단으로 맺는다", () => {
	assert.equal(plainBody("가\n\n---\n\n나"), "가\n\n나");
	assert.equal(needsCheck("가 [확인 필요] 나 [확인 필요: 도입률 숫자]"), 2);
	assert.match(promptConvert({ title: "t", kind: "통찰", body: "글", q3: "", kinds: ["card"], strategy: {} }), /마지막 문단으로 맺는다/);
});
