import assert from "node:assert/strict";
import { test } from "node:test";
import { findByName, foldName, nameScore } from "../src/name-match.ts";
import { withEntry, readRecordLine } from "../src/morning/do-model.ts";
import { recordLines, whyWord } from "../src/morning/record.ts";
import { booksOfYear, collectBooks, finishedOn, ofTheDay, parseBookNote, parseEntries, parseReadLines, piles, readingNow, upsertReadLine, yearsOf } from "../src/reading/model.ts";
import { T } from "../src/morning/strings.ts";
import { bookMatches } from "../src/shelf/model.ts";

// Made-up books only.

test("책 찾기: 띄어쓰기 · 대소문자 · NFD · 부분 · 오타 한두 글자를 견딘다", () => {
	const name = "달빛 아래 작은 정원";
	for (const q of ["달빛아래작은정원", "달빛  아래", "작은 정원", "정원 달빛", name.normalize("NFD"), "달빛 아레 작은 정원", "달빛 아래 작은 정언", "달빛 아래 작은 정원 (개정판)", "달빛 아래 작은 저ㅇ", "작은 졍원"]) assert.ok(nameScore(q, name) > 0, q);
	assert.ok(nameScore("달빛", name.normalize("NFD")) > 0, "드라이브의 NFD 이름");
	assert.ok(nameScore("deep  WORK", "Deep Work") === 100 && nameScore("deep wrok", "Deep Work") > 0);
	for (const q of ["바다", "산책", "달리기 교본", "", "  ", "·"]) assert.equal(nameScore(q, name), 0, q);
	assert.equal(nameScore("가", "나"), 0);
	assert.deepEqual(findByName(["작은 정원사", "정원", "바다"], "정원", (x) => x), ["정원", "작은 정원사"]);
	assert.equal(foldName("《달빛》: 1".normalize("NFD")), "달빛1");
});

test("서가의 「책 찾기」: 붙여 써도, NFD여도, 한 글자 틀려도 찾는다", () => {
	const b = { wiki: "생활 위키", slug: "home-cooking", label: "집밥 요리 노트".normalize("NFD"), summary: "날마다 먹는 밥", path: "", tags: [], articles: [], updated: "" };
	for (const q of ["집밥요리", "homecooking", "HOME cooking", "집밥 요라", "날마다 먹는", "생활위키"]) assert.ok(bookMatches(b, q), q);
	assert.ok(!bookMatches(b, "여행") && !bookMatches(b, "···"));
});

const read = (title: string, from: number, to: number, sum = "", think = "", quote = "") => ({ title, from, to, sum, think, quote });
const info = { title: "가짜 책", isbn: "", author: "아무개", publisher: "", published: "", pages: 30, cover: "" };

test("독서 노트를 날짜별로 다시 읽는다", () => {
	let text = withEntry(null, read("가짜 책", 1, 11, "첫 요약\n\n둘째 문단\n## 제목처럼 쓴 줄", "첫 생각", "옮긴 구절\n둘째 줄\n\n다른 구절"), "2025-12-30", info);
	text = withEntry(text, read("가짜 책", 11, 30, "끝 요약"), "2026-01-02");
	const e = parseEntries(text);
	assert.deepEqual(e.map((x) => [x.date, x.from, x.to]), [["2026-01-02", 11, 30], ["2025-12-30", 1, 11]]);
	assert.equal(e[1].sum, "첫 요약\n\n둘째 문단\n## 제목처럼 쓴 줄");
	assert.equal(e[1].think, "첫 생각");
	assert.equal(e[1].quote, "옮긴 구절\n둘째 줄\n\n다른 구절");
	assert.equal(e[0].rest, "");
	assert.equal(parseEntries("## 2026-01-02\n\n손으로 쓴 글\n\n### 요약\n\n요약")[0].rest, "손으로 쓴 글");
	const b = parseBookNote("12 Flywheel/책 읽기/02 산출물/가짜 책.md", text)!;
	assert.deepEqual([b.title, b.info?.pages, finishedOn(b)], ["가짜 책", 30, "2026-01-02"]);
	assert.equal(parseBookNote("x.md", "---\ntype: note\n---\n"), null);
});

test("책별 모으기 · 연도별 묶기: 노트, 기록 줄, 하루 기록이 한 책으로", () => {
	const note = parseBookNote("p/02 산출물/가짜 책.md", withEntry(withEntry(null, read("가짜 책", 1, 11, "요약"), "2025-12-30", info), read("가짜 책", 11, 30, "끝"), "2026-01-02"))!;
	const record = `# 책 읽기 기록\n\n### 2025-11-05\n${readRecordLine(read("옛 책".normalize("NFD"), 5, 17))}\n\n### 2026-01-02\n- 아침 독서: 《가짜책》 11→30쪽 (19쪽)\n- 다른 줄\n`;
	const books = collectBooks({
		notes: [note],
		lines: parseReadLines(record),
		days: {
			"2026-01-03": { log: {}, read: read("새 책", 1, 9) },
			"2026-01-04": { log: {}, read: read("펴지 않은 책", 1, 0) },
		},
		current: { title: "이제 펼 책", info: null },
	});
	assert.deepEqual(books.map((b) => b.title).sort(), ["가짜 책", "새 책", "옛 책", "이제 펼 책"]);
	assert.equal(books.find((b) => b.title === "가짜 책")!.entries.length, 2);
	assert.deepEqual(yearsOf(books), [2026, 2025]);
	assert.deepEqual(booksOfYear(books, 2025).map((x) => [x.book.title, x.done, x.days, x.pages]), [["옛 책", false, 1, 12], ["가짜 책", false, 1, 10]]);
	assert.deepEqual(booksOfYear(books, 2026).map((x) => [x.book.title, x.done, x.pages]), [["가짜 책", true, 19], ["새 책", false, 8]]);
	assert.deepEqual(readingNow(books, "2026-01-05", "이제 펼 책").map((b) => b.title), ["이제 펼 책", "새 책"]);
	assert.deepEqual(piles([1, 2, 3], 2), [[1, 2], [3]]);
});

test("같은 날 두 책의 기록 줄은 서로 지우지 않는다", () => {
	const line = (t: string, to: number) => readRecordLine(read(t, 1, to));
	let text = upsertReadLine("# 기록\n", "2026-01-02", line("하나", 5), "하나");
	text = upsertReadLine(text, "2026-01-02", line("둘", 5), "둘");
	text = upsertReadLine(text, "2026-01-02", line("하나", 9), "하나");
	assert.deepEqual(parseReadLines(text).map((x) => [x.title, x.entry.to]), [["하나", 9], ["둘", 5]]);
	text = upsertReadLine(text, "2026-01-02", line("둘 (고침)", 5), "둘 (고침)", "둘");
	assert.deepEqual(parseReadLines(text).map((x) => x.title), ["하나", "둘 (고침)"]);
});

test("응원 문구는 날마다 하나씩 돌아간다", () => {
	assert.equal(T.readCheers.length, 20);
	const days = Array.from({ length: 20 }, (_, i) => ofTheDay(T.readCheers, `2026-03-${String(i + 1).padStart(2, "0")}`));
	assert.equal(new Set(days).size, 20);
});

test("건너뛴 이유가 없으면 기록에 괄호를 쓰지 않는다", () => {
	assert.equal(whyWord({ state: "skipped", sec: 0 }), "");
	const plan = [{ id: "vision" as const, minutes: 1, on: true, days: [] }];
	assert.ok(recordLines({ log: { vision: { state: "skipped", sec: 0 } } }, plan).includes(`- ${T.skipped}: ${T.steps.vision}`));
});
