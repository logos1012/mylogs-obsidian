import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMedia, dayOf, filterMedia, isScanned, kindOf, type Listed, linkOf, listProblem, listSources, monthsOf, nameFromKey, NO_FILTER, type NoteScan, ownersOf, type Places, type ScanCache, scanNote, scanVault, sourcesOf } from "../src/media/model.ts";

const NOW = new Date("2026-12-24T12:00:00Z");
const PUBLIC = "artifacts/studio/";
const ROOTS = sourcesOf("artifacts/studio").map((s) => s.prefix);
const HOST = "https://mybucket.s3.ap-northeast-2.amazonaws.com/";
const PIC = `${PUBLIC}2026/11/20261101-210346-스크린샷-오후-9.03.png`;
const obj = (key: string, size = 1000, modified = "2026-11-01T12:00:00.000Z") => ({ key, url: HOST + key, size, modified });
const lists = (pub: string[], priv: string[] = [], wake: string[] = []): Listed[] => [
	{ id: "public", prefix: PUBLIC, items: pub.map((k) => obj(k)), cut: false, problem: "" },
	{ id: "projects", prefix: "private/projects/", items: priv.map((k) => obj(k)), cut: false, problem: "" },
	{ id: "wake", prefix: "wakeupjake/", items: wake.map((k) => obj(k)), cut: false, problem: "" },
];
const PLACES: Places = {
	list: [
		{ type: "project", id: "P-1", name: "독서 모임", side: "회사", path: "05 P/회사/독서 모임/독서 모임.md", folder: "05 P/회사/독서 모임" },
		{ type: "request", id: "R-20261201-1", name: "예산 조사", side: "회사", path: "05 P/회사 업무함/2026/예산 조사.md", folder: "" },
	],
	diaryRoot: "09 Diary",
	rooms: ["12 Flywheel"],
};
const notesOf = (texts: Record<string, string>) => Object.entries(texts).flatMap(([p, t]): NoteScan[] => [scanNote(p, t, ROOTS)].filter((n) => n !== null));
const make = (l: Listed[], texts: Record<string, string> = {}, o: { unread?: string[]; waiting?: Set<string>; now?: Date } = {}) => buildMedia({ lists: l, scan: { notes: notesOf(texts), unread: o.unread ?? [] }, places: PLACES, now: o.now ?? NOW, waiting: o.waiting });
const useOf = (key: string, texts: Record<string, string>) => make(lists([key]), texts)[0].use;

test("a link counts in every spelling a note can hold", () => {
	const enc = HOST + PIC.split("/").map(encodeURIComponent).join("/");
	const spellings: Record<string, string> = {
		plain: `![x](${HOST}${PIC})`,
		encoded: `![x](${enc})`,
		lower: `![x](${enc.replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase())})`,
		twice: enc.replace(/%/g, "%25"),
		frontmatter: `---\nmedia: ["${enc}"]\n---\n`,
		code: "```\n" + HOST + PIC + "\n```",
		s3: `s3://mybucket/${PIC}`,
		nfd: `![x](${HOST}${PIC.normalize("NFD")})`,
		slashes: `"${(HOST + PIC).replace(/\//g, "\\/")}"`,
		unicode: JSON.stringify(HOST + PIC).replace(/[가-힣]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`),
		query: `<img src="${enc}?v=1&amp;w=2">`,
		sentence: `파일은 ${HOST}${PIC}예요.`,
		slashesEncoded: encodeURIComponent(PIC),
	};
	for (const [name, text] of Object.entries(spellings)) assert.equal(useOf(PIC, { "a.md": text }), "used", name);
	assert.equal(useOf(PIC, { "b.canvas": JSON.stringify({ nodes: [{ type: "link", url: enc }] }) }), "used");
	assert.equal(useOf(PIC, { "a.md": "아무 링크도 없는 노트" }), "unused");
});

test("a key kept decomposed (NFD) or with odd characters is found", () => {
	const nfd = `${PUBLIC}2026/11/사진 (1) 100%.png`.normalize("NFD");
	assert.equal(useOf(nfd, { "a.md": `![x](${HOST}${encodeURI(nfd.normalize("NFC"))})` }), "used");
	assert.equal(useOf(nfd, { "a.md": `![x](<${HOST}${nfd}>)` }), "used");
	assert.equal(useOf(`${PUBLIC}a b.png`, { "a.md": `${HOST}${PUBLIC}a+b.png` }), "used");
});

test("a doubtful mention is not a use, and never 'unused' either", () => {
	assert.equal(useOf(PIC, { "a.md": "20261101-210346-스크린샷-오후-9.03.PNG 를 올림" }), "name");
	const deep = `${PUBLIC}threads/reports/r1/data.csv`;
	assert.equal(useOf(deep, { "a.md": `보고서는 ${PUBLIC}threads/reports/r1/ 아래에 있다` }), "folder");
	assert.equal(useOf(deep, { "a.md": `\`${PUBLIC}threads/reports/r1\`` }), "folder");
	// another report, and folders every upload shares
	assert.equal(useOf(deep, { "a.md": `${PUBLIC}threads/reports/r10/ · \`${PUBLIC}\` · ${PUBLIC}2026/11/` }), "unused");
	assert.equal(useOf(PIC, { "a.md": `미디어는 ${PUBLIC}2026/11/ 아래에 올린다` }), "unused");
});

test("one file's link does not use its neighbour", () => {
	const a = `${PUBLIC}2026/11/a.png`;
	const b = `${PUBLIC}2026/11/b.png`;
	const got = make(lists([a, b]), { "a.md": HOST + a });
	assert.deepEqual(got.map((f) => [f.key, f.use]), [[a, "used"], [b, "unused"]]);
});

test("files of a web page are kept, the page itself is judged", () => {
	const page = `${PUBLIC}threads/reports/r1/index.html`;
	const got = make(lists([page, `${PUBLIC}threads/reports/r1/img/1.jpg`, `${PUBLIC}2026/11/x.html`, `${PUBLIC}2026/11/lone.jpg`]), {});
	assert.deepEqual(Object.fromEntries(got.map((f) => [f.key.slice(PUBLIC.length), f.use])), { "threads/reports/r1/index.html": "unused", "threads/reports/r1/img/1.jpg": "page", "2026/11/x.html": "unused", "2026/11/lone.jpg": "unused" });
	assert.equal(got.find((f) => f.key.endsWith("1.jpg"))!.page, page);
});

test("the morning screen's own pictures and music are never 'unused'", () => {
	const f = make(lists([], ["private/projects/morning/room-1.jpg", "private/projects/morningwalk/a.jpg"]));
	const [room, other] = ["room-1", "walk/a"].map((x) => f.find((y) => y.key.includes(x))!);
	assert.deepEqual([room.use, room.owner.type, room.owner.name], ["plugin", "plugin", "아침 시작"]);
	assert.equal(other.use, "unused");
});

test("nothing is unused while notes are unread, just uploaded, or waiting for their line", () => {
	const l = lists([PIC]);
	assert.equal(buildMedia({ lists: l, scan: null, places: PLACES, now: NOW })[0].use, "scan");
	assert.equal(make(l, {}, { unread: ["x.md"] })[0].use, "unread");
	assert.equal(make(l, {}, { waiting: new Set([PIC]) })[0].use, "waiting");
	assert.equal(make(l, {}, { now: new Date("2026-11-02T11:59:00Z") })[0].use, "recent");
	assert.equal(make(l, {}, { now: new Date("2026-11-02T12:00:00Z") })[0].use, "unused");
	l[0].items[0].modified = "";
	assert.equal(make(l)[0].use, "recent");
});

test("a 참고자료 note gives the name, the AI line and the owner", () => {
	const key = "private/projects/P-1/20261224-162815-7b9ad5-발표-자료.pdf";
	const [f] = make(lists([], [key]), { "05 P/회사/독서 모임/99 작업실/10 자료/참고자료.md": `# 참고자료\n\n## 40 회의\n- 2026-12-24 [발표 자료 \\[최종\\].pdf](s3://mybucket/${key}) · 24.2MB\n    - AI 요약: 12월 모임 발표\n` });
	assert.deepEqual([f.name, f.ai, f.owner, f.open, f.use, f.kind], ["발표 자료 [최종].pdf", "12월 모임 발표", { type: "project", name: "독서 모임", side: "회사" }, false, "used", "doc"]);
});

test("owners come from the private key, or from the note that uses a public file", () => {
	const got = make(
		lists([PIC, `${PUBLIC}2026/11/p.png`], ["private/projects/inbox/R-20261201-1/20261201-101010-a1b2c3-양식.hwpx", "private/projects/P-1/book/20261224-163214-d4c2a686-표지.png", "private/projects/diary/2026/20261224-163214-d4c2a686.jpg", "private/projects/P-gone/20261201-101010-a1b2c3-a.pdf"]),
		{ "10 Archive/대화.md": HOST + PIC, "12 Flywheel/글쓰기/02 산출물/글.md": HOST + PIC, "05 P/회사/독서 모임/01 초안/초안.md": `${HOST}${PUBLIC}2026/11/p.png` },
	);
	const of = Object.fromEntries(got.map((f) => [f.name, `${f.owner.type}/${f.owner.name}/${f.owner.side}`]));
	assert.deepEqual(of, { "스크린샷-오후-9.03.png": "room/글쓰기/", "p.png": "project/독서 모임/회사", "양식.hwpx": "request/예산 조사/회사", "표지.png": "book/독서 모임/회사", "2026-12-24.jpg": "diary/일기/개인", "a.pdf": "project/P-gone/" });
	// a book is its project's when choosing
	assert.equal(ownersOf(got).find((o) => o.id === "project:독서 모임")!.count, 2);
});

test("Wake Up Jake: one row per take, unreadable originals say so, never unused", () => {
	const got = make(lists([], [], ["wakeupjake/inbox/b1/IMG_1.mov", "wakeupjake/orig/X/b2/IMG_2.mov", "wakeupjake/view/X/b2/IMG_2.mp4", "wakeupjake/thumb/X/b2/IMG_2.jpg", "wakeupjake/meta/X/b2/IMG_2.json", "wakeupjake/experiments.json"]));
	assert.deepEqual(got.map((f) => [f.key, f.viewKey, f.thumbKey, f.use, f.open]), [
		["wakeupjake/inbox/b1/IMG_1.mov", "", "", "app", false],
		["wakeupjake/orig/X/b2/IMG_2.mov", "wakeupjake/view/X/b2/IMG_2.mp4", "wakeupjake/thumb/X/b2/IMG_2.jpg", "app", false],
	]);
});

test("pictures no screen draws, and very big ones, get no thumbnail", () => {
	const l = lists([], ["private/projects/P-1/a.heic", "private/projects/P-1/b.png", "private/projects/P-1/c.png"]);
	l[1].items[2].size = 17 * 1024 * 1024;
	assert.deepEqual(make(l).map((f) => [f.kind, !!f.thumbKey]), [["photo", false], ["photo", true], ["photo", false]]);
});

test("names and kinds from keys", () => {
	assert.equal(nameFromKey(`${PUBLIC}2026/11/20261107-082904-cafe12-photo.jpg`), "cafe12-photo.jpg");
	assert.equal(nameFromKey("private/projects/P-1/20261224-162815-7b9ad5-발표자료.pdf"), "발표자료.pdf");
	assert.equal(nameFromKey(`${PUBLIC}threads/r1/index.html`), "r1/index.html");
	assert.equal(useOf(`${PUBLIC}threads/r1/index.html`, { "a.md": "다른 곳의 index.html" }), "unused");
	assert.equal(nameFromKey(`${PUBLIC}youtube/sb-01.png`), "sb-01.png");
	assert.deepEqual(["png", "heic", "mov", "m4a", "hwpx", ""].map(kindOf), ["photo", "photo", "video", "audio", "doc", "doc"]);
});

test("one folder that fails does not hide the others; a cut list is said", async () => {
	const list = async (prefix: string) => {
		if (prefix === "wakeupjake/") throw new Error("S3 목록 실패 (403) AccessDenied: User: arn:aws:iam::1:user/me is not authorized");
		return [obj(`${prefix}a.png`), obj(`${prefix}b.png`)];
	};
	const got = await listSources(sourcesOf("artifacts/studio"), list, [], 2);
	assert.deepEqual(got.map((l) => [l.id, l.items.length, l.cut]), [["public", 2, true], ["projects", 2, true], ["wake", 0, false]]);
	assert.match(got[2].problem, /403/);
	assert.doesNotMatch(got[2].problem, /arn|user/);
	const offline = await listSources(sourcesOf("artifacts/studio"), async () => Promise.reject(new Error("net::ERR")), got, 2);
	assert.deepEqual(offline.map((l) => l.items.length), [2, 2, 0]);
	assert.match(offline[0].problem, /인터넷/);
	assert.match(listProblem(new Error("S3 목록 실패 (403) SignatureDoesNotMatch: x")), /키가 맞지/);
	assert.deepEqual(sourcesOf("private/projects").map((s) => s.id), ["projects", "wake"]);
});

test("notes are read again only when they changed; an unreadable one is reported", async () => {
	const cache: ScanCache = new Map();
	let reads: string[] = [];
	let broken = true;
	const files = [{ path: "a.md", mtime: 1, size: 5 }, { path: "b.canvas", mtime: 1, size: 5 }, { path: "c.pdf", mtime: 1, size: 5 }];
	const read = async (f: { path: string }) => {
		reads.push(f.path);
		if (f.path === "b.canvas" && broken) throw new Error("offline");
		return HOST + PIC;
	};
	const first = await scanVault(files, read, ROOTS, cache);
	assert.deepEqual([reads, first!.unread, first!.notes.length], [["a.md", "b.canvas"], ["b.canvas"], 1]);
	reads = [];
	broken = false;
	const second = await scanVault(files, read, ROOTS, cache);
	assert.deepEqual([reads, second!.unread, second!.notes.length], [["b.canvas"], [], 2]);
	files[0].mtime = 2;
	reads = [];
	await scanVault(files.slice(0, 1), read, ROOTS, cache);
	assert.deepEqual([reads, [...cache.keys()]], [["a.md"], ["a.md"]]);
	assert.equal(await scanVault([{ path: "z.md", mtime: 1, size: 1 }], read, ROOTS, new Map(), { stopped: () => true }), null);
	assert.deepEqual([isScanned({ path: "x.js", size: 100 }), isScanned({ path: "x.js", size: 5_000_000 }), isScanned({ path: "x.html", size: 5_000_000 })], [true, false, true]);
});

test("a long line without spaces is read quickly", () => {
	const t = Date.now();
	scanNote("a.html", `<img src="data:image/png;base64,${"A".repeat(3_000_000)}">.png`, ROOTS);
	assert.ok(Date.now() - t < 2000);
});

test("choosing: words, kind, owner, side, visibility, date, unused", () => {
	const key = "private/projects/P-1/20261224-162815-7b9ad5-a.pdf";
	const l = lists([PIC, `${PUBLIC}2026/11/clip.mp4`], [key]);
	l[1].items[0].modified = "2026-12-24T01:00:00.000Z";
	const all = make(l, { "05 P/회사/독서 모임/참고자료.md": `- 2026-12-24 [계획.pdf](s3://mybucket/${key}) · 1KB\n    - AI 요약: 겨울 독서 계획표\n` });
	const names = (f: Partial<typeof NO_FILTER>) => filterMedia(all, { ...NO_FILTER, ...f }, NOW).map((x) => x.name);
	assert.deepEqual(names({}), ["계획.pdf", "스크린샷-오후-9.03.png", "clip.mp4"].sort((a, b) => all.findIndex((x) => x.name === a) - all.findIndex((x) => x.name === b)));
	assert.deepEqual(names({ query: "겨울 모임" }), ["계획.pdf"]);
	assert.deepEqual(names({ query: "CLIP" }), ["clip.mp4"]);
	assert.deepEqual(names({ kind: "video" }), ["clip.mp4"]);
	assert.deepEqual(names({ owner: "project:독서 모임" }), ["계획.pdf"]);
	// the two public files have no known owner: shown on both sides
	assert.equal(names({ side: "회사" }).length, 3);
	assert.equal(names({ side: "개인" }).length, 2);
	assert.ok(!names({ side: "개인" }).includes("계획.pdf"));
	assert.deepEqual(names({ visibility: "private" }), ["계획.pdf"]);
	assert.deepEqual(names({ period: "7" }), ["계획.pdf"]);
	assert.equal(names({ period: "2026-11" }).length, 2);
	assert.equal(names({ unused: true }).length, 2);
	assert.deepEqual(monthsOf(all), ["2026-12", "2026-11"]);
	assert.equal(dayOf("x"), "");
});

test("the copied link is never a temporary address", () => {
	const pub = (k: string) => HOST + k;
	assert.equal(linkOf({ open: true, key: "artifacts/studio/a.png" }, "mybucket", pub), `${HOST}artifacts/studio/a.png`);
	assert.equal(linkOf({ open: false, key: "private/projects/P-1/가 (1).png" }, "mybucket", pub), "s3://mybucket/private/projects/P-1/가%20%281%29.png");
});

test("side: a file with no known owner shows on both sides, a known one only on its own", () => {
	const f = (side: string) => ({ key: "k", name: "n", summary: "", kind: "photo", visibility: "public", modified: "2026-12-01", use: "unused", owner: { type: "none", name: "", side } }) as never;
	const now = new Date("2026-12-24");
	assert.equal(filterMedia([f("")], { ...NO_FILTER, side: "회사" }, now).length, 1);
	assert.equal(filterMedia([f("")], { ...NO_FILTER, side: "개인" }, now).length, 1);
	assert.equal(filterMedia([f("개인")], { ...NO_FILTER, side: "회사" }, now).length, 0);
});

test("the daily backgrounds are one row of the plugin; a news picture is judged by its notes", () => {
	const days = ["0101", "1223", "1224"].map((d) => `private/projects/morning/day/${d}.jpg`);
	const news = "private/projects/news/2026/2026-12-24-1.jpg";
	const files = make(lists([], [...days, "private/projects/morning/room-1.jpg", news]), { "a.md": `파일: s3://mybucket/${news}` });
	assert.equal(files.length, 3);
	const set = files.find((f) => f.many)!;
	assert.deepEqual([set.many, set.name, set.size, set.use, set.key, set.owner.name], [3, "날마다 바뀌는 배경 3장", 3000, "plugin", days[2], "아침 시작"]);
	const pic = files.find((f) => f.key === news)!;
	assert.deepEqual([pic.owner.name, pic.use], ["뉴스 그림", "used"]);
	assert.equal(make(lists([], [news]))[0].use, "unused");
});
