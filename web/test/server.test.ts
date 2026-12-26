import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Boot, spanOf } from "../shared/api.ts";
import { hashOf } from "../server/steps.ts";
import { dateOf } from "../../src/morning/model.ts";
import { addDays } from "../../src/parser.ts";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "morning-web-"));
const vault = join(dir, "vault");
const today = dateOf(new Date());
const ym = today.slice(0, 7);
const ORIGIN = "https://mini.example.test:8443";
const OWNER = "owner@example.test";
let base = "";
let child: ChildProcess;
let log = "";

const put = (path: string, text: string) => {
	mkdirSync(dirname(join(vault, path)), { recursive: true });
	writeFileSync(join(vault, path), text);
};
const at = (path: string) => readFileSync(join(vault, path), "utf8");
const DECK = "12 Flywheel/영어 공부/02 산출물/패턴.md";
const deck = `---\ntype: english-deck\n---\n# 패턴\n\n- 하나 뜻 (card:: E-20260101-1)\n  - one\n- 둘 뜻 (card:: E-20260101-2)\n  - two\n`;
const PAD = `04 Daily Pad/${today.slice(0, 4)}/${today}.md`;
const pad = `---\ntype: daily-pad\nupdated: 2026-01-01\n---\n# ${today}\n\n## 메모\n- 메모\n\n## 아침 시작\n- 한 것: 비전\n`;

before(async () => {
	execFileSync(process.execPath, [join(web, "build.mjs")], { env: { ...process.env, MORNING_WEB_DIST: join(dir, "dist") } });
	put("12 Flywheel/Flywheel.md", `---\ntype: flywheel\nelements: 2\n---\n# Flywheel\n\n## 요소\n\n| id | 이름 | 상태 | 목표 | 시작 |\n| --- | --- | --- | --- | --- |\n| F-2 | [[책 읽기/책 읽기\\|책 읽기]] | 사용 |  | 2026-01-01 |\n| F-10 | [[영어 공부/영어 공부\\|영어 공부]] | 사용 |  | 2026-01-01 |\n`);
	put("12 Flywheel/책 읽기/책 읽기.md", "---\ntype: flywheel-element\nid: F-2\ntitle: 책 읽기\nstatus: 사용\nsince: 2026-01-01\n---\n# 책 읽기\n");
	put("12 Flywheel/영어 공부/영어 공부.md", "---\ntype: flywheel-element\nid: F-10\ntitle: 영어 공부\nstatus: 사용\nsince: 2026-01-01\nworkspace: english\n---\n# 영어 공부\n");
	put(DECK, deck);
	put("12 Flywheel/책 읽기/02 산출물/다른 노트.md", "---\ntype: memo\n---\n비밀\n");
	put("00 Vision Board/Vision Board.md", "---\ntype: vision-board\n---\n# Vision Board\n");
	put("09 Diary/비밀.md", "남이 보면 안 되는 글");
	put(PAD, pad);
	put(".obsidian/plugins/mylogs/data.json", JSON.stringify({ studio: { s3Bucket: "b", s3Region: "r", s3SecretAccessKey: "SECRET-IN-SETTINGS" }, morning: { padOn: true, readTitle: "어제 책" }, morningDays: { [today]: { log: { vision: { state: "done", sec: 5 } }, must: "꼭", read: { title: "어제 책", from: 1, to: 5, sum: "앞 요약" } } } }));
	symlinkSync(join(vault, "09 Diary/비밀.md"), join(vault, "12 Flywheel/책 읽기/02 산출물/고리.md"));
	const port = await new Promise<number>((ok) => {
		const s = createServer().listen(0, "127.0.0.1", () => {
			const p = (s.address() as { port: number }).port;
			s.close(() => ok(p));
		});
	});
	const config = join(dir, "config.json");
	writeFileSync(config, JSON.stringify({ owner: OWNER, origin: ORIGIN, vault, port, data: join(dir, "data"), token: "" }));
	child = spawn(process.execPath, [join(dir, "dist/server.mjs")], { env: { ...process.env, MORNING_WEB_CONFIG: config } });
	for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => (log += String(d)));
	for (let i = 0; i < 100 && !log.includes("morning-web on"); i++) await new Promise((r) => setTimeout(r, 100));
	assert.match(log, /morning-web on/);
	base = `http://127.0.0.1:${port}`;
});
after(() => child?.kill());

const ID = { "tailscale-user-login": OWNER };
const get = (path: string, headers: Record<string, string> = ID) => fetch(base + path, { headers });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { ...ID, origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const save = (path: string, before: string | null, next: string, date = today) => post("/api/save", { path, base: before === null ? "" : hashOf(before), ...spanOf(before ?? "", next), date });

test("신원: 헤더가 없거나 다른 사람이면 모든 길이 403", async () => {
	for (const path of ["/", "/app.js", `/api/boot?date=${today}`, "/media/private/projects/morning/room-1.jpg", "/none"]) {
		assert.equal((await get(path, {})).status, 403, path);
		assert.equal((await get(path, { "tailscale-user-login": "other@example.test" })).status, 403, path);
	}
	assert.equal((await get("/", { ...ID, "tailscale-funnel-request": "?1" })).status, 403);
	assert.equal((await get("/")).status, 200);
	assert.equal((await get("/", { "tailscale-user-login": OWNER.toUpperCase() })).status, 200);
});

test("쓰기: 다른 곳에서 온 요청은 받지 않고, 다른 사이트에 읽혀 주지 않는다", async () => {
	const day = { date: today, rev: 99, day: { log: {} } };
	assert.equal((await post("/api/day", day, { origin: "https://evil.example" })).status, 403);
	assert.equal((await fetch(`${base}/api/day`, { method: "POST", headers: { ...ID, "content-type": "application/json" }, body: "{}" })).status, 403);
	assert.equal((await post("/api/day", day, { "content-type": "text/plain" })).status, 403);
	assert.equal((await post("/api/day", day, { "sec-fetch-site": "cross-site" })).status, 403);
	assert.equal((await get(`/api/boot?date=${today}`, { ...ID, "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" })).status, 403);
	const r = await get("/");
	assert.equal(r.headers.get("access-control-allow-origin"), null);
	assert.match(r.headers.get("content-security-policy") ?? "", /default-src 'none'.*frame-ancestors 'none'/);
	assert.equal((await fetch(`${base}/api/boot`, { method: "PUT", headers: { ...ID, origin: ORIGIN } })).status, 403);
});

test("처음 받는 것: 쓰는 파일만, 열쇠 없이, 글쓰기는 계획에서 빠진다", async () => {
	const r = await get(`/api/boot?date=${today}`);
	const text = await r.text();
	assert.equal(r.status, 200);
	assert.doesNotMatch(text, /SECRET-IN-SETTINGS|남이 보면|비밀|example\.test/);
	const b = JSON.parse(text) as Boot;
	assert.ok(b.files.some((f) => f.path === DECK && f.text === deck));
	assert.deepEqual(b.settings.morning.steps.filter((s) => s.on && ["write", "topic", "plan"].includes(s.id)), []);
	// the work Obsidian has of the day is there, what was only seen is not
	assert.equal(b.today.day.must, "꼭");
	assert.equal(b.today.day.read?.sum, "앞 요약");
	assert.deepEqual(b.today.day.log, {});
	assert.equal((await get("/api/boot?date=2020-01-01")).status, 400);
	const m = (await (await get(`/api/morning?date=${today}`)).json()) as { failed: string[]; maeil: { state: string } };
	assert.deepEqual(m.failed, []);
});

test("경로: 정해진 파일이 아니면 읽지도 쓰지도 못한다", async () => {
	for (const path of ["09 Diary/비밀.md", "../data/state.json", "12 Flywheel/../09 Diary/비밀.md", "/etc/hosts", ".obsidian/plugins/mylogs/data.json", "12 Flywheel/책 읽기/02 산출물/다른 노트.md", "12 Flywheel/책 읽기/02 산출물/고리.md", "12 Flywheel/영어 공부/02 산출물/새 파일.md", PAD, "", 3]) {
		const r = await post("/api/read", { path, date: today });
		assert.ok(r.status >= 400, String(path));
		assert.doesNotMatch(await r.text(), /비밀|남이/);
		if (typeof path === "string") assert.ok((await save(path, null, "---\ntype: reading-note\n---\n웹시험")).status >= 400, path);
	}
	// hubs and the registry can be read, not changed
	assert.equal((await post("/api/read", { path: "12 Flywheel/Flywheel.md", date: today })).status, 200);
	assert.equal((await save("12 Flywheel/Flywheel.md", at("12 Flywheel/Flywheel.md"), "x")).status, 400);
	assert.equal(at("09 Diary/비밀.md"), "남이 보면 안 되는 글");
	for (const key of ["private/projects/P-1/a.pdf", "private/projects/P-1/a.png", "private/projects/morning/../P-1/a.png", "artifacts/x.png", "private/projects/english/listen/a.m4a"]) assert.equal((await get(`/media/${encodeURIComponent(key)}`)).status, 404, key);
	assert.equal((await get("/vision/..%2F09%20Diary%2F비밀.md")).status, 404);
});

test("저장: 그사이 바뀌었으면 409와 지금 글, 덮어쓰지 않는다", async () => {
	const next = deck.replace("(card:: E-20260101-1)", `(card:: E-20260101-1) (learned:: ${today})`);
	assert.equal((await save(DECK, deck, next)).status, 200);
	assert.equal(at(DECK), next);
	const late = await save(DECK, deck, deck.replace("two", "TWO"));
	assert.equal(late.status, 409);
	assert.equal(((await late.json()) as { text: string }).text, next);
	assert.equal(at(DECK), next);
	// a deck never loses a card, and never becomes another kind of note
	assert.equal((await save(DECK, next, next.replace(/- 둘 뜻[\s\S]*$/, ""))).status, 400);
	assert.equal((await save(DECK, next, next.replace("english-deck", "memo"))).status, 400);
	assert.equal(at(DECK), next);
	assert.deepEqual(readdirSync(join(vault, dirname(DECK))).filter((f) => f.includes("tmp")), []);
});

test("독서 노트: 새로 만들고, 같은 이름이 이미 있으면 409, 옵시디언이 쓴 오늘 글은 남는다", async () => {
	const path = "12 Flywheel/책 읽기/02 산출물/새 책.md";
	const note = (body: string) => `---\ntype: reading-note\ntitle: "새 책"\n---\n# 새 책\n\n## ${today}\n\n### 요약\n\n${body}\n`;
	assert.equal((await save("12 Flywheel/책 읽기/02 산출물/나쁜: 이름.md", null, note("x"))).status, 400);
	assert.equal((await save(path, null, "---\ntype: memo\n---\nx")).status, 400);
	assert.equal((await save(path, null, note("웹 하나"))).status, 200);
	assert.equal((await save(path, null, note("또"))).status, 409);
	// its own entry is written anew
	const one = at(path);
	assert.equal((await save(path, one, note("웹 둘"))).status, 200);
	assert.equal(at(path), note("웹 둘"));
	// Obsidian wrote the day meanwhile: kept, above the web's
	writeFileSync(join(vault, path), note("옵시디언"));
	const r = (await (await save(path, note("옵시디언"), note("웹 셋"))).json()) as { text: string };
	assert.equal(r.text, at(path));
	assert.ok(r.text.indexOf("옵시디언") > 0 && r.text.indexOf("옵시디언") < r.text.indexOf("웹 셋"));
	assert.equal(r.text.match(new RegExp(`^## ${today}`, "gm"))?.length, 2);
	void ym;
});

test("하루 기록: 차례가 어긋나면 409, 파일에 남고, 오늘 언저리 날만", async () => {
	const day = { log: { read: { state: "done", sec: 70 } }, must: "하나", read: { title: "책", from: 1, to: 12 } };
	assert.deepEqual(await (await post("/api/day", { date: today, rev: 0, day })).json(), { rev: 1 });
	const r = await post("/api/day", { date: today, rev: 0, day: { log: {} } });
	assert.equal(r.status, 409);
	assert.deepEqual(await r.json(), { date: today, rev: 1, day });
	assert.equal((await post("/api/day", { date: addDays(today, -9), rev: 0, day })).status, 400);
	assert.deepEqual(JSON.parse(readFileSync(join(dir, "data/state.json"), "utf8")).days[today], { rev: 1, day });
	const settings = readFileSync(join(vault, ".obsidian/plugins/mylogs/data.json"), "utf8");
	await post("/api/prefs", { readTitle: "새 책", heard: ["abcdefghijk", "bad"] });
	const b = (await (await get(`/api/boot?date=${today}`)).json()) as Boot;
	assert.equal(b.settings.morning.readTitle, "새 책");
	assert.deepEqual(b.settings.morning.heard, ["abcdefghijk"]);
	// the plugin's own file is never written
	assert.equal(readFileSync(join(vault, ".obsidian/plugins/mylogs/data.json"), "utf8"), settings);
});

test("Daily Pad: 플러그인의 칸은 그대로 두고 웹의 칸 하나만 쓴다", async () => {
	for (let i = 0; i < 2; i++) assert.deepEqual(await (await post("/api/record", { date: today })).json(), { state: "saved" });
	const page = at(PAD);
	assert.ok(page.includes("## 아침 시작\n- 한 것: 비전\n"));
	assert.equal(page.match(/^## 아침 시작 \(웹\)$/gm)?.length, 1);
	assert.match(page, /- 읽은 책: 《책》 1→12쪽/);
	// 글쓰기 is Obsidian's: not 못 한 것 here
	assert.doesNotMatch(page, /못 한 것:.*(글쓰기|주제 글)/);
	assert.ok(page.includes("## 메모\n- 메모\n"));
});

test("물어보기: 웹의 문답은 자기 노트에, 물음과 주소는 정해진 것만", async () => {
	const ask = { key: `maeil|${today}|기사`, q: "왜요?", a: "[기사] 그래서요.", at: "07:00" };
	assert.equal((await post("/api/asks", { date: today, ask })).status, 200);
	const dirOf = join(vault, "07 Shelf/매일경제 A1/질문");
	assert.deepEqual(readdirSync(dirOf), [`${today} 매일경제 질문 (웹).md`]);
	assert.match(readFileSync(join(dirOf, `${today} 매일경제 질문 (웹).md`), "utf8"), /왜요\?[\s\S]*그래서요/);
	assert.equal((await post("/api/page", { url: "http://127.0.0.1:1/" })).status, 400);
	assert.equal((await post("/api/ask", { web: true, prompt: "x".repeat(100_000) })).status, 400);
	assert.equal((await post("/api/wiki", { date: today, ...ask, wiki: "../09 Diary" })).status, 400);
	assert.equal((await get("/api/books?from=http://x&title=a")).status, 400);
});

const INBOX = "12 Flywheel/영어 공부/99 작업실/받은 표현.md";
const sayRaw = (body: string, type: string, headers: Record<string, string> = {}) => fetch(`${base}/api/say`, { method: "POST", headers: { ...ID, origin: ORIGIN, "content-type": type, ...headers }, body });

test("받은 표현: 주인만, 같은 주소에서만, JSON과 글 둘 다", async () => {
	assert.deepEqual(await (await get("/api/say")).json(), { ok: true, count: 0, items: [] });
	assert.equal((await fetch(`${base}/api/say`, { method: "POST", headers: { origin: ORIGIN, "content-type": "text/plain" }, body: "몰래" })).status, 403);
	assert.equal((await sayRaw("몰래", "text/plain", { origin: "https://evil.example" })).status, 403);
	assert.equal((await fetch(`${base}/api/say`, { method: "POST", headers: { ...ID, "content-type": "text/plain" }, body: "몰래" })).status, 403);
	assert.equal((await sayRaw("몰래", "application/x-www-form-urlencoded")).status, 403);
	assert.equal((await sayRaw("몰래", "text/plain", { "sec-fetch-site": "cross-site" })).status, 403);
	assert.equal(existsSync(join(vault, INBOX)), false);

	assert.deepEqual(await (await post("/api/say", { text: " 이건 좀\n애매한데 " })).json(), { ok: true, count: 1, say: "받았어요. 지금 1개 쌓였어요." });
	assert.deepEqual(await (await sayRaw("이건 좀 애매한데", "text/plain; charset=utf-8")).json(), { ok: true, count: 1, already: true, say: "이미 있어요. 지금 1개 쌓였어요." });
	for (const bad of [{ text: "  \n " }, { text: 3 }, {}, { text: "가".repeat(501) }]) assert.equal((await post("/api/say", bad)).status, 400);
	assert.equal((await post("/api/say", { text: "가".repeat(500) })).status, 200);
	assert.match(at(INBOX), /^---\ntype: english-inbox\nupdated: \d{4}-\d{2}-\d{2}\n---\n# 받은 표현\n/);
	assert.match(at(INBOX), /## 받은 것\n\n- 이건 좀 애매한데 \(at:: \d{4}-\d{2}-\d{2} \d{2}:\d{2}\)\n- 가+ \(at::[^\n]*\n\n## 정리한 것\n$/);
});

test("받은 표현: 한꺼번에 열 개가 와도 모두 남는다", async () => {
	const all = await Promise.all(Array.from({ length: 10 }, (_, i) => post("/api/say", { text: `동시에 ${i}` })));
	assert.ok(all.every((r) => r.status === 200));
	const got = (await (await get("/api/say")).json()) as { count: number; items: { text: string }[] };
	assert.equal(got.count, 12);
	for (let i = 0; i < 10; i++) assert.ok(got.items.some((x) => x.text === `동시에 ${i}`));
});

test("들은 교재: 목록의 그 줄에만 적고, 폰에 함께 준다", async () => {
	const LIST = "12 Flywheel/영어 공부/99 작업실/듣기 목록.md";
	assert.equal((await post("/api/listen/heard", { id: "abcdefghijk" })).status, 404);
	const list = "---\ntype: listen-registry\n---\n## 교재 (1개)\n\n- [하나](https://youtu.be/abcdefghijk) (sec:: 9) (added:: 2026-01-01) (state:: ready) [[x|교재]]\n";
	put(LIST, list);
	assert.deepEqual(await (await post("/api/listen/heard", { id: "abcdefghijk" })).json(), { ok: true, heard: today });
	assert.equal(at(LIST), list.replace("(state:: ready)", `(state:: ready) (heard:: ${today})`));
	const b = (await (await get(`/api/boot?date=${today}`)).json()) as Boot;
	assert.deepEqual(b.heard, { abcdefghijk: today });
	assert.deepEqual(await (await post("/api/listen/heard", { id: "abcdefghijk", off: true })).json(), { ok: true, heard: null });
	assert.equal(at(LIST), list);
	for (const bad of [{ id: "x" }, { id: "abcdefghijk", date: "2026-02-30" }, { id: "abcdefghijk", date: 1 }]) assert.equal((await post("/api/listen/heard", bad)).status, 400);
	assert.equal((await post("/api/listen/heard", { id: "abcdefghijk" }, { origin: "https://evil.example" })).status, 403);
	assert.equal((await post("/api/listen/heard", { id: "abcdefghijk" }, { "content-type": "text/plain" })).status, 403);
});

test("기록(log)에는 경로도 글도 주소도 없다", () => {
	assert.doesNotMatch(log, /example\.test|비밀|책 읽기|X-Amz|왜요|애매|몰래/);
	assert.ok(existsSync(join(dir, "data/state.json")));
});
