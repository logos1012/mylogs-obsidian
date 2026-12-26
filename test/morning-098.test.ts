import assert from "node:assert/strict";
import { test } from "node:test";
import { upsertSummary } from "../src/english/model.ts";
import { bookFar, bookInfo, googleUrl, infoLine, infoOfNote, openLibraryUrl, parseGoogle, parseOpenLibrary, pickIsbn, withBookInfo } from "../src/morning/book-info.ts";
import { entryLines, hasNote, passages, READ_PREFIX, readingElement, readRecordLine, withEntry } from "../src/morning/do-model.ts";
import { floatMsg } from "../src/morning/float-page.ts";
import { cardNotes, lessonBefore, lessonOfDay, linkState, nextRepeat, nudged, parseLesson, parseRegistry, registrySkeleton, withHeard, sentenceAt, sentenceLine, spanOf, videoId, withQueued, withSentence } from "../src/morning/listen-model.ts";
import { mergeMorning, stepProgress } from "../src/morning/model.ts";

const TODAY = "2026-12-25";

// ───────────────────────── 진행바 ─────────────────────────

test("the bar's segment of the step now on: its own count or the clock, whichever is further", () => {
	assert.equal(stepProgress({ own: null, spent: 0, minutes: 2, part: 1 }), null, "셀 것이 없는 1부 단계는 꽉 찬 「지금」");
	assert.equal(stepProgress({ own: 0.5, spent: 0, minutes: 2, part: 1 }), 0.5);
	assert.equal(stepProgress({ own: null, spent: 300, minutes: 10, part: 2 }), 0.5);
	assert.equal(stepProgress({ own: 0.8, spent: 300, minutes: 10, part: 2 }), 0.8);
	assert.equal(stepProgress({ own: 0.2, spent: 3000, minutes: 10, part: 2 }), 1, "넘쳐도 꽉 찬 데서 멈춘다");
	assert.equal(stepProgress({ own: -1, spent: 0, minutes: 0, part: 2 }), 0);
});

// ───────────────────────── 책 찾기 ─────────────────────────

test("책 찾기: only the title goes out, and what comes back is made plain", () => {
	assert.ok(googleUrl(" 사피엔스 ").startsWith("https://www.googleapis.com/books/v1/volumes?q=intitle%3A%EC%82%AC%ED%94%BC%EC%97%94%EC%8A%A4&"));
	assert.ok(!/key=/.test(googleUrl("x")) && openLibraryUrl("데미안").startsWith("https://openlibrary.org/search.json?title=%EB%8D%B0%EB%AF%B8%EC%95%88&"));
	assert.equal(pickIsbn(["8934972467", "978-89-349-7246-4"]), "9788934972464");
	assert.equal(pickIsbn(["893497246X", "x"]), "893497246X");
	const g = parseGoogle({
		items: [
			{ volumeInfo: { title: "사피엔스", subtitle: "유인원에서 사이보그까지", authors: ["유발 하라리", "조현욱"], publisher: "김영사", publishedDate: "2015-11-23", pageCount: 636, industryIdentifiers: [{ type: "ISBN_10", identifier: "8934972467" }, { type: "ISBN_13", identifier: "9788934972464" }], imageLinks: { thumbnail: "http://books.google.com/books/content?id=x&img=1" } } },
			{ volumeInfo: { title: "사피엔스", authors: ["유발 하라리", "조현욱"], publisher: "김영사", publishedDate: "2015-11-23", pageCount: 636, industryIdentifiers: [{ type: "ISBN_13", identifier: "9788934972464" }] } },
			{ volumeInfo: { authors: ["제목 없음"] } },
			"x",
		],
	});
	assert.equal(g.length, 1, "같은 ISBN은 한 번, 제목 없는 것은 뺀다");
	assert.deepEqual(g[0], { title: "사피엔스", isbn: "9788934972464", author: "유발 하라리, 조현욱", publisher: "김영사", published: "2015-11-23", pages: 636, cover: "https://books.google.com/books/content?id=x&img=1" });
	assert.equal(infoLine(g[0]), "유발 하라리, 조현욱 · 김영사 · 2015 · 636쪽 · ISBN 9788934972464");
	assert.deepEqual([bookFar(g[0], 318), bookFar(g[0], 9999), bookFar(g[0], 0), bookFar({ ...g[0], pages: 0 }, 10), bookFar(null, 10)], [50, 100, null, null, null]);
	const o = parseOpenLibrary({ docs: [{ title: "데미안", author_name: ["헤르만 헤세"], publisher: ["민음사", "다른 곳"], first_publish_year: 1919, number_of_pages_median: 239, isbn: ["8937460440", "9788937460449"], cover_i: 123 }, { title: "" }] });
	assert.deepEqual(o, [{ title: "데미안", isbn: "9788937460449", author: "헤르만 헤세", publisher: "민음사", published: "1919", pages: 239, cover: "https://covers.openlibrary.org/b/id/123-M.jpg" }]);
	assert.deepEqual([parseGoogle(null), parseGoogle({ items: "x" }), parseOpenLibrary({}), parseOpenLibrary("x")], [[], [], [], []]);
	// what the settings keep is checked on the way in
	assert.equal(bookInfo({ title: "" }), null);
	assert.deepEqual(bookInfo({ title: " 책 ", isbn: "nope", pages: "12", cover: "javascript:alert(1)", published: "어제" }), { title: "책", isbn: "", author: "", publisher: "", published: "", pages: 12, cover: "" });
	assert.equal(mergeMorning({ readBook: { title: "사피엔스", isbn: "9788934972464" } }).readBook?.isbn, "9788934972464");
	assert.equal(mergeMorning({ readBook: "x" }).readBook, null);
});

test("the book's facts go into its note's properties once, and are read back", () => {
	const b = bookInfo({ title: "사피엔스", isbn: "9788934972464", author: "유발 하라리", publisher: "김영사", published: "2015-11-23", pages: 636, cover: "https://books.google.com/x" })!;
	const r = { title: "사피엔스", from: 112, to: 122, sum: "인지 혁명." };
	const first = withEntry(null, r, TODAY, b);
	assert.ok(first.startsWith('---\ntype: reading-note\ntitle: "사피엔스"\nisbn: "9788934972464"\nauthor: "유발 하라리"\npublisher: "김영사"\npublished: "2015-11-23"\npages: 636\ncover: "https://books.google.com/x"\ncreated: 2026-12-25\nupdated: 2026-12-25\n---\n# 사피엔스\n'));
	assert.deepEqual(infoOfNote(first, "사피엔스"), b);
	assert.equal(withEntry(first, r, TODAY, b), first, "다시 써도 같다");
	// a note made before the book was picked gets them; what it says already stays
	const old = withEntry(null, r, "2026-12-24").replace("created:", "author: \"내가 적은 이름\"\ncreated:");
	const got = withBookInfo(old, b);
	assert.ok(got.includes('author: "내가 적은 이름"') && !got.includes("유발") && got.includes('isbn: "9788934972464"\n') && got.indexOf("isbn:") < got.indexOf("created:"));
	assert.equal(withBookInfo("# 속성 없는 노트\n", b), "# 속성 없는 노트\n");
	assert.equal(infoOfNote("# 없음", "책"), null);
	assert.equal(infoOfNote(withEntry(null, r, TODAY), "사피엔스"), null);
});

// ───────────────────────── 책 읽기: 원문 · 바퀴 ─────────────────────────

test("원문: each passage is a quote of its own in the note, and it alone is worth a note", () => {
	assert.deepEqual(passages(" 첫 구절\n둘째 줄 \n\n\n  둘째 구절\r\n\r\n"), ["첫 구절\n둘째 줄", "둘째 구절"]);
	assert.deepEqual(passages(undefined), []);
	assert.equal(hasNote({ title: "책", from: 0, to: 0, quote: "구절" }), true);
	assert.deepEqual(entryLines({ title: "책", from: 1, to: 11, quote: "첫 구절\n둘째 줄\n\n# 제목처럼 보이는 구절", sum: "요약", think: "생각" }, TODAY), [
		"## 2026-12-25 · 1→11쪽 (10쪽)", "",
		"### 원문", "", "> 첫 구절", "> 둘째 줄", "", "> # 제목처럼 보이는 구절", "",
		"### 요약", "", "요약", "",
		"### 내 생각", "", "생각", "",
	]);
	assert.deepEqual(floatMsg({ t: "text", from: "1", to: "2", quote: "구절", sum: "", think: "" }), { t: "text", from: "1", to: "2", quote: "구절", sum: "", think: "" });
});

test("the wheel's 책 읽기 element is found by its hub, and the day is one line of its record", () => {
	const all = [{ name: "운동", folder: "12 Flywheel/운동" }, { name: "책 읽기", folder: "12 Flywheel/책 읽기" }, { name: "독서 모임", folder: "x", workspace: "reading", status: "폐기" }];
	assert.equal(readingElement(all)?.folder, "12 Flywheel/책 읽기");
	assert.equal(readingElement([...all, { name: "읽기", folder: "12 Flywheel/읽기", workspace: "reading" }])?.name, "읽기", "허브의 workspace가 이름보다 먼저");
	assert.equal(readingElement([{ name: "운동", folder: "a" }, { name: "독서", folder: "" }]), null);
	const r = { title: "사피엔스", from: 112, to: 122, sum: "요약", note: "12 Flywheel/책 읽기/02 산출물/사피엔스.md" };
	const line = readRecordLine(r);
	assert.equal(line, "- 아침 독서: 《사피엔스》 112→122쪽 (10쪽) · [[12 Flywheel/책 읽기/02 산출물/사피엔스|독서 노트]]");
	assert.equal(readRecordLine({ title: "사피엔스", from: 0, to: 0 }), "", "읽은 것이 없으면 줄도 없다");
	assert.equal(readRecordLine(undefined), "");
	const rec = "---\ntype: flywheel-record\nelement: F-2\nmonth: 2026-12\n---\n# 책 읽기 기록 2026-12\n\n### 2026-12-24\n- 손으로 적은 줄\n";
	const once = upsertSummary(rec, TODAY, line, READ_PREFIX);
	assert.ok(once.endsWith(`### 2026-12-24\n- 손으로 적은 줄\n\n### 2026-12-25\n${line}\n`));
	const more = upsertSummary(once, TODAY, readRecordLine({ ...r, to: 130 }), READ_PREFIX);
	assert.equal(more.split("아침 독서:").length, 2, "같은 날은 한 줄을 고쳐 쓴다");
	assert.ok(more.includes("112→130쪽 (18쪽)") && more.includes("- 손으로 적은 줄"));
	// the English line of the same day is its own
	assert.ok(upsertSummary(once, TODAY, "- 영어 스튜디오: 복습 1장(알았음 1 · 몰랐음 0), 새 카드 0장").includes(line));
});

// ───────────────────────── 듣기: 링크 · 목록 ─────────────────────────

const ID = "5L5Rwz0dQz4";
const REG = [
	"---", "type: listen-registry", "updated: 2026-12-25", "---", "# 듣기 목록", "", "설명 - 줄", "",
	"## 넣을 링크", "", "- https://www.youtube.com/watch?v=aaaaaaaaaaa&t=3s", "- 링크가 아닌 줄", "",
	"## 교재 (2개)",
	`- [Gal Pal, Rachel Green](https://youtu.be/${ID}) (sec:: 59) (added:: 2026-12-25) (state:: ready) [[12 Flywheel/영어 공부/02 산출물/듣기/Gal Pal, Rachel Green (${ID})|교재]]`,
	"- [Second](https://youtu.be/bbbbbbbbbbb) (sec:: 61) (added:: 2026-12-26) (state:: ready) [[듣기/Second (bbbbbbbbbbb)|교재]]",
	`- [Same again](https://youtu.be/${ID}) (sec:: 59) (added:: 2026-12-27) (state:: ready)`,
	"- [Not ready](https://youtu.be/ccccccccccc) (sec:: 61) (added:: 2026-12-26) (state:: failed)",
	"",
].join("\n");

test("a link is known by its video, whatever form it comes in", () => {
	for (const l of [`https://www.youtube.com/watch?v=${ID}`, `https://www.youtube.com/watch?v=${ID}&list=PLabc&index=3&t=12s`, `https://youtu.be/${ID}?si=xyz`, `https://www.youtube.com/shorts/${ID}`, `https://www.youtube.com/embed/${ID}?rel=0`, `https://m.youtube.com/watch?app=desktop&v=${ID}`, `https://music.youtube.com/watch?feature=share&v=${ID}`, `<https://youtu.be/${ID}>`, ID])
		assert.equal(videoId(l), ID, l);
	for (const l of ["", "https://example.com/watch?v=" + ID, "https://www.youtube.com/playlist?list=PLabc", "https://youtu.be/short", `https://www.youtube.com/watch?v=${ID}x`]) assert.equal(videoId(l), null, l);
});

test("듣기 목록: the lessons in order, the links waiting, and what giving a link comes to", () => {
	const r = parseRegistry(REG);
	assert.deepEqual(r.lessons.map((l) => [l.id, l.title, l.sec, l.added]), [[ID, "Gal Pal, Rachel Green", 59, "2026-12-25"], ["bbbbbbbbbbb", "Second", 61, "2026-12-26"]]);
	assert.equal(r.lessons[0].note, `12 Flywheel/영어 공부/02 산출물/듣기/Gal Pal, Rachel Green (${ID}).md`);
	assert.deepEqual(r.queue, ["https://www.youtube.com/watch?v=aaaaaaaaaaa&t=3s", "링크가 아닌 줄"]);
	assert.deepEqual(parseRegistry(null), { lessons: [], queue: [] });
	assert.deepEqual(linkState(`https://youtu.be/${ID}?si=1`, r), { kind: "have", lesson: r.lessons[0] });
	assert.deepEqual(linkState(`https://www.youtube.com/watch?v=${ID}&list=PL1`, r), { kind: "have", lesson: r.lessons[0] });
	assert.deepEqual(linkState("https://youtu.be/aaaaaaaaaaa", r), { kind: "queued", id: "aaaaaaaaaaa" });
	assert.deepEqual(linkState("https://youtu.be/zzzzzzzzzzz", r), { kind: "new", id: "zzzzzzzzzzz" });
	assert.deepEqual(linkState("프렌즈 영상", r), { kind: "bad" });
	const next = withQueued(REG, "zzzzzzzzzzz");
	assert.deepEqual(parseRegistry(next).queue.at(-1), "https://youtu.be/zzzzzzzzzzz");
	assert.equal(parseRegistry(next).lessons.length, 2);
	assert.ok(next.includes("- 링크가 아닌 줄\n- https://youtu.be/zzzzzzzzzzz\n\n## 교재 (2개)"), "다른 줄은 그대로");
	const fresh = withQueued(registrySkeleton(TODAY), "zzzzzzzzzzz");
	assert.ok(fresh.includes("## 넣을 링크\n\n- https://youtu.be/zzzzzzzzzzz\n\n## 교재 (0개)"));
	assert.deepEqual(parseRegistry(withQueued("# 내가 만든 목록\n", "zzzzzzzzzzz")).queue, ["https://youtu.be/zzzzzzzzzzz"]);
	assert.equal(parseRegistry(withQueued(REG.replace(/\n/g, "\r\n"), "zzzzzzzzzzz")).queue.length, 3);
});

test("the lesson of the day: the next one not finished, the same all day, and the one before once more", () => {
	const L = parseRegistry(REG).lessons;
	const day = (ids: string[], on = "2026-12-20") => L.map((l) => (ids.includes(l.id) ? { ...l, heard: on } : l));
	assert.equal(lessonOfDay(L, TODAY)!.id, ID);
	assert.equal(lessonOfDay(day([ID]), TODAY)!.id, "bbbbbbbbbbb", "끝낸 다음 날은 다음 교재");
	assert.equal(lessonOfDay(day([ID], TODAY), TODAY)!.id, ID, "오늘 끝낸 것은 오늘 내내 오늘 것");
	assert.equal(lessonOfDay(day([ID]), TODAY, ID)!.id, ID, "고른 것");
	assert.equal(lessonOfDay(L, TODAY, "zzzzzzzzzzz")!.id, ID, "목록에서 지운 것은 다음 것으로");
	assert.equal(lessonOfDay(day([ID, "bbbbbbbbbbb"]), TODAY), null);
	assert.equal(lessonOfDay([], TODAY), null);
	const two = day([ID, "bbbbbbbbbbb"]);
	assert.equal(lessonBefore(two, two[1])!.id, ID);
	assert.equal(lessonBefore(day([ID]), day([ID])[0]), null);
	assert.equal(lessonBefore(L, L[0]), null);
});

test("듣기 목록의 (heard::): the line keeps the rest, the first day stays", () => {
	const marked = withHeard(REG, ID, "2026-12-26");
	assert.ok(marked.includes(`(state:: ready) (heard:: 2026-12-26) [[12 Flywheel/영어 공부/02 산출물/듣기/Gal Pal, Rachel Green (${ID})|교재]]`));
	assert.equal(marked.replace(" (heard:: 2026-12-26)", ""), REG, "다른 것은 한 글자도 바뀌지 않는다");
	assert.deepEqual(parseRegistry(marked).lessons.map((l) => l.heard), ["2026-12-26", ""]);
	assert.equal(withHeard(marked, ID, "2027-01-01"), marked);
	assert.equal(withHeard(REG, "zzzzzzzzzzz", "2026-12-26"), REG);
	assert.equal(withHeard(REG, ID, "내일"), REG);
	const crlf = withHeard(REG.replace(/\n/g, "\r\n"), "bbbbbbbbbbb", "2026-12-26");
	assert.ok(crlf.includes("(heard:: 2026-12-26) [[듣기/Second (bbbbbbbbbbb)|교재]]\r\n"));
});

// ───────────────────────── 듣기: 교재 노트 ─────────────────────────

const NOTE = [
	"---", "type: listen-lesson", `id: ${ID}`, 'title: "Gal Pal, Rachel Green"', `source: https://youtu.be/${ID}`, "seconds: 59.48", `audio: s3://mylogs-yoonwoo/private/projects/english/listen/${ID}.m4a`, "added: 2026-12-25", "---",
	"# Gal Pal, Rachel Green", "", "설명", "", "## 문장", "",
	"- 0.15 → 2.77 | Joey, you will totally keep it in check this time.",
	"  - 뜻: 조이, 이번엔 네가 확실히 잘 자제할 거야.",
	"  - 소리: keep it in은 '키피린'처럼 들린다.",
	"  - 패턴: keep ~ in check는 '~을 억제하다'.",
	"  - 뉘앙스: 힘주어 안심시키는 말투다.",
	"- 2.65 → 5.77 | And plus, you know, the publicity would be really good for your career. (lead:: -0.2) (tail:: 0.4) (fixed:: 1)",
	"  - 뜻: 게다가 홍보가 되면 네 경력에 도움이 될 거야.",
	"  - 확인: publicity가 맞는지",
	"- 5.65 -> 7.29 | And you deserve that.",
	"- 9 → 8 | 거꾸로 된 줄",
	"- 시각 없는 줄",
	"", "## 핵심 표현", "",
	"- keep ~ in check — ~을 억제하다 (kind:: 패턴) (ex:: 1)",
	"- be good for - ~에 도움이 되다 (kind:: 표현)",
	"- 뜻 없는 줄",
	"",
].join("\n");

test("a lesson's note: its sentences with their times, meaning and notes, and its key phrases", () => {
	const n = parseLesson(NOTE)!;
	assert.deepEqual([n.id, n.title, n.seconds, n.audio], [ID, "Gal Pal, Rachel Green", 59.48, `s3://mylogs-yoonwoo/private/projects/english/listen/${ID}.m4a`]);
	assert.equal(n.sentences.length, 3);
	assert.deepEqual(n.sentences[0], { from: 0.15, to: 2.77, text: "Joey, you will totally keep it in check this time.", ko: "조이, 이번엔 네가 확실히 잘 자제할 거야.", sound: "keep it in은 '키피린'처럼 들린다.", pattern: "keep ~ in check는 '~을 억제하다'.", nuance: "힘주어 안심시키는 말투다." });
	assert.deepEqual(n.sentences[1], { from: 2.65, to: 5.77, text: "And plus, you know, the publicity would be really good for your career.", lead: -0.2, tail: 0.4, fixed: true, ko: "게다가 홍보가 되면 네 경력에 도움이 될 거야.", check: "publicity가 맞는지" });
	assert.deepEqual(n.sentences[2], { from: 5.65, to: 7.29, text: "And you deserve that." });
	assert.deepEqual(n.keys, [{ en: "keep ~ in check", ko: "~을 억제하다", kind: "패턴", ex: 1 }, { en: "be good for", ko: "~에 도움이 되다", kind: "표현", ex: 0 }]);
	assert.deepEqual([parseLesson(null), parseLesson("# 아무 노트"), parseLesson(NOTE.replace(`id: ${ID}`, "id: nope")), parseLesson(NOTE.slice(0, NOTE.indexOf("## 문장")))], [null, null, null, null]);
	assert.deepEqual(cardNotes(n.sentences[0]), ["소리: keep it in은 '키피린'처럼 들린다.", "패턴: keep ~ in check는 '~을 억제하다'.", "뉘앙스: 힘주어 안심시키는 말투다."]);
	assert.deepEqual(cardNotes(n.sentences[2]), []);
});

test("a cut moved or a word corrected changes that sentence's own line and nothing else", () => {
	const n = parseLesson(NOTE)!;
	const moved = withSentence(NOTE, 0, nudged(n.sentences[0], "tail", 0.2));
	assert.ok(moved.includes("- 0.15 → 2.77 | Joey, you will totally keep it in check this time. (tail:: 0.2)\n  - 뜻: 조이,"));
	assert.equal(moved.replace(" (tail:: 0.2)", ""), NOTE, "다른 줄은 글자 하나 바뀌지 않는다");
	assert.equal(parseLesson(moved)!.sentences[0].tail, 0.2);
	const fixed = withSentence(NOTE, 2, { ...n.sentences[2], text: "And you  deserve it.", fixed: true });
	assert.ok(fixed.includes("- 5.65 → 7.29 | And you deserve it. (fixed:: 1)\n- 9 → 8"));
	assert.equal(withSentence(NOTE, 9, n.sentences[0]), NOTE);
	assert.equal(parseLesson(withSentence(NOTE.replace(/\n/g, "\r\n"), 1, n.sentences[1]))!.sentences.length, 3);
	assert.equal(sentenceLine({ from: 1.004, to: 2.5, text: "Hi." }), "- 1 → 2.5 | Hi.");
	// back to where it was leaves no mark; the reach is bounded
	assert.equal(sentenceLine(nudged(nudged(n.sentences[0], "lead", -0.2), "lead", 0.2)), sentenceLine(n.sentences[0]));
	let s = n.sentences[0];
	for (let i = 0; i < 30; i++) s = nudged(s, "tail", 0.2);
	assert.equal(s.tail, 2);
});

test("what is played for a sentence, which one is on, and how often it repeats", () => {
	const n = parseLesson(NOTE)!;
	assert.deepEqual(spanOf(n.sentences[0]), { from: 0.1, to: 2.82 });
	assert.deepEqual(spanOf(n.sentences[1]), { from: 2.4, to: 6.22 }, "손으로 옮긴 만큼");
	assert.deepEqual(spanOf({ from: 0.02, to: 59.47, text: "x" }, 59.48), { from: 0, to: 59.48 }, "음성 길이를 넘지 않는다");
	assert.deepEqual([sentenceAt(n.sentences, 0), sentenceAt(n.sentences, 0.2), sentenceAt(n.sentences, 2.5), sentenceAt(n.sentences, 30)], [-1, 0, 1, 2]);
	assert.deepEqual([nextRepeat(1), nextRepeat(3), nextRepeat(5), nextRepeat(0)], [3, 5, 0, 1]);
});
