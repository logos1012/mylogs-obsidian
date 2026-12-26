import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { State } from "../shared/api.ts";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(app, "..");
const dir = mkdtempSync(join(tmpdir(), "note-live-"));
const folder = join(dir, "vault/생각 노트");
const NOW = join(folder, "지금 노트.md");
const ORIGIN = "https://mini.example.test:8444";
const OWNER = "owner@example.test";
const config = join(dir, "config.json");
let base = "";
let child: ChildProcess;
let log = "";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: () => boolean | Promise<boolean>, ms = 5000) => {
	for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await what()) return;
	assert.fail(`not in time: ${what}`);
};

async function run(): Promise<void> {
	log = "";
	child = spawn(process.execPath, [join(dir, "dist/server.mjs")], { env: { ...process.env, NOTE_LIVE_CONFIG: config } });
	for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => (log += String(d)));
	await until(() => log.includes("note-live on"));
}
before(async () => {
	execFileSync(process.execPath, [join(app, "build.mjs")], { env: { ...process.env, NOTE_LIVE_DIST: join(dir, "dist") } });
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(dir, "vault/비밀.md"), "남의 글");
	writeFileSync(join(folder, "Duet 지침.md"), "지침");
	writeFileSync(NOW, "---\nview: 구조\n---\n# 처음\n- 가\n");
	const port = await new Promise<number>((ok) => {
		const s = createServer().listen(0, "127.0.0.1", () => {
			const p = (s.address() as { port: number }).port;
			s.close(() => ok(p));
		});
	});
	writeFileSync(config, JSON.stringify({ owner: OWNER, origin: ORIGIN, folder, port, data: join(dir, "data") }));
	base = `http://127.0.0.1:${port}`;
	await run();
});
after(() => child?.kill());

const ID = { "tailscale-user-login": OWNER };
const get = (path: string, headers: Record<string, string> = ID) => fetch(base + path, { headers });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { ...ID, origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const state = async () => (await (await get("/api/state")).json()) as State;
const file = () => readFileSync(NOW, "utf8");
const note = (args: string[], input?: string) => execFileSync(process.execPath, [join(dir, "dist/note.mjs"), ...args], { env: { ...process.env, NOTE_LIVE_CONFIG: config }, input, encoding: "utf8" });

test("신원이 없거나 남이면 모든 길이 403, 다른 곳에서 온 쓰기도 403", async () => {
	for (const path of ["/", "/app.js", "/api/state", "/api/events", "/api/list", "/none"]) {
		assert.equal((await get(path, {})).status, 403, path);
		assert.equal((await get(path, { "tailscale-user-login": "other@example.test" })).status, 403, path);
	}
	assert.equal((await get("/", { ...ID, "tailscale-funnel-request": "?1" })).status, 403);
	assert.equal((await post("/api/new", { title: "" }, { origin: "https://evil.example.test" })).status, 403);
	assert.equal((await post("/api/new", { title: "" }, { "content-type": "text/plain" })).status, 403);
	assert.match(file(), /# 처음/);
	for (const path of ["/", "/app.js", "/app.css", "/sw.js", "/manifest.webmanifest", "/icon-180.png", "/favicon.ico", "/pencil-96.png", "/pencil-192.png", "/pencil-512.png", "/apple-touch-icon.png"]) assert.equal((await get(path)).status, 200, path);
});

test("파일이 바뀌면 열린 줄로 바로 온다: 덮어쓰기, 바꿔 놓기, 잠깐 빈 파일", async () => {
	const stop = new AbortController();
	const r = await fetch(`${base}/api/events`, { headers: ID, signal: stop.signal });
	assert.equal(r.headers.get("content-encoding"), null);
	const seen: State[] = [];
	void (async () => {
		let rest = "";
		const words = new TextDecoder();
		for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) {
			rest += words.decode(p, { stream: true });
			for (let i = rest.indexOf("\n\n"); i >= 0; i = rest.indexOf("\n\n")) {
				const m = /event: state\ndata: (.*)/.exec(rest.slice(0, i));
				if (m) seen.push(JSON.parse(m[1]) as State);
				rest = rest.slice(i + 2);
			}
		}
	})().catch(() => undefined);
	const last = () => seen[seen.length - 1]?.text ?? "";
	await until(() => last().includes("- 가"));
	writeFileSync(NOW, "# 처음\n- 가\n- 나\n");
	await until(() => last().includes("- 나"));
	writeFileSync(`${NOW}.new`, "# 처음\n- 가\n- 나\n- 다\n");
	renameSync(`${NOW}.new`, NOW);
	await until(() => last().includes("- 다"));
	const n = seen.length;
	writeFileSync(NOW, "");
	await wait(300);
	writeFileSync(NOW, "# 처음\n- 가\n- 나\n- 다\n- 라\n");
	await until(() => last().includes("- 라"));
	assert.ok(seen.slice(n).every((s) => s.text), "빈 화면을 보내지 않는다");
	stop.abort();
});

test("고치기: 본 뒤에 바뀐 글은 덮어쓰지 않는다", async () => {
	const s = await state();
	writeFileSync(NOW, "# 처음\n- 듀엣이 고침\n");
	const r = await post("/api/write", { text: "# 처음\n- 내가 고침\n", base: s.rev });
	assert.equal(r.status, 409);
	assert.match(file(), /듀엣이 고침/);
	assert.equal((await post("/api/write", { text: "# 처음\n- 내가 고침\n", base: (await state()).rev })).status, 200);
	assert.match(file(), /내가 고침/);
	assert.equal((await post("/api/write", { text: "  ", base: (await state()).rev })).status, 400);
	const both = await Promise.all(["하나", "둘"].map(async (w) => (await post("/api/write", { text: `- ${w}`, base: s.rev })).status));
	assert.deepEqual(both, [409, 409]);
});

test("보기, 되돌리기, 다시", async () => {
	await post("/api/view", { view: "마인드맵" });
	assert.match(file(), /view: 마인드맵[\s\S]*내가 고침/);
	writeFileSync(NOW, file().replace("내가 고침", "또 고침"));
	const s = await state();
	assert.equal(s.canUndo, true);
	assert.equal((await post("/api/undo", { base: "0" })).status, 409);
	await post("/api/undo", { base: s.rev });
	assert.match(file(), /view: 마인드맵[\s\S]*내가 고침/);
	await post("/api/redo", {});
	assert.match(file(), /또 고침/);
	assert.equal((statSync(join(dir, "data/history.json")).mode & 0o777).toString(8), "600");
	unlinkSync(NOW);
	await wait(1500);
	const gone = await state();
	assert.equal(gone.text, null);
	await post("/api/undo", { base: gone.rev });
	assert.match(file(), /또 고침/);
});

test("보관, 새 노트, 다시 열기", async () => {
	const kept = join(folder, "보관");
	for (let i = 0; i < 2; i++) assert.equal((await post("/api/keep", {})).status, 200);
	assert.equal(readdirSync(kept).length, 1, "같은 글은 한 번만");
	await post("/api/new", { title: "둘째" });
	assert.equal(readdirSync(kept).length, 1);
	assert.match(file(), /# 둘째\n$/);
	assert.equal((await post("/api/keep", {})).status, 400);
	const [k] = ((await (await get("/api/list")).json()) as { notes: { name: string }[] }).notes;
	assert.match(((await (await get(`/api/kept?name=${encodeURIComponent(k.name)}`)).json()) as { text: string }).text, /또 고침/);
	await post("/api/open", { name: k.name });
	assert.match(file(), /또 고침/);
});

test("노트 폴더 밖은 읽지도 쓰지도 않는다", async () => {
	symlinkSync(join(dir, "vault/비밀.md"), join(folder, "보관/고리.md"));
	for (const name of ["../../비밀.md", "../Duet 지침.md", "/etc/hosts", ".숨김.md", "고리.md"]) {
		const r = await get(`/api/kept?name=${encodeURIComponent(name)}`);
		assert.ok(r.status >= 400, name);
		assert.doesNotMatch(await r.text(), /남의 글|지침/);
		assert.ok((await post("/api/open", { name })).status >= 400, name);
	}
	assert.equal(readFileSync(join(dir, "vault/비밀.md"), "utf8"), "남의 글");
	assert.equal(readFileSync(join(folder, "Duet 지침.md"), "utf8"), "지침");
});

test("note 명령: 읽기, 통째로 바꾸기, 보기, 보관, 새로, 되돌리기", async () => {
	assert.equal(note(["read"]), file());
	note(["write"], "---\nview: 구조\n---\n# 말로\n- 하나\n");
	assert.match(file(), /# 말로/);
	assert.throws(() => execFileSync(process.execPath, [join(dir, "dist/note.mjs"), "write"], { env: { ...process.env, NOTE_LIVE_CONFIG: config }, input: " ", stdio: "pipe" }));
	await until(async () => /말로/.test((await state()).text ?? ""));
	note(["view", "마인드맵"]);
	assert.match(file(), /view: 마인드맵/);
	note(["write"], file().replace("하나", "둘"));
	await until(async () => /둘/.test((await state()).text ?? ""));
	assert.match(note(["undo"]), /되돌렸어요/);
	assert.match(file(), /하나/);
	assert.match(note(["new", "다음", "생각"]), /보관하고/);
	assert.match(file(), /# 다음 생각/);
	assert.match(note(["list"]), /말로\.md/);
	assert.deepEqual(readdirSync(folder).filter((n) => n.endsWith(".tmp")), []);
});

test("껐다 켜도 이어지고, 적힌 것에 글이 없다", async () => {
	assert.doesNotMatch(log, /고침|비밀|@/);
	child.kill();
	await until(() => child.exitCode !== null || child.signalCode !== null);
	writeFileSync(NOW, "# 꺼진 사이\n- 가\n");
	await run();
	const s = await state();
	assert.match(s.text ?? "", /꺼진 사이/);
	assert.equal(s.canUndo, true);
});

test("떼어 낼 수 있고, 저장소에 주인도 열쇠도 주소도 없다", () => {
	const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (n === "dist" ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
	for (const f of [...walk(join(root, "src")), ...walk(join(root, "web")), join(root, "esbuild.config.mjs")].filter((f) => /\.(ts|mjs|sh)$/.test(f))) assert.doesNotMatch(readFileSync(f, "utf8"), /note-live/, f);
	for (const f of walk(app).filter((f) => /\.(ts|mjs|sh|md|html|css|js|webmanifest)$|\/note$/.test(f))) assert.doesNotMatch(readFileSync(f, "utf8"), /[\w.]+@(?!example\.test)[\w-]+\.(com|net|kr)|AKIA[0-9A-Z]{12}|tail[0-9a-f]{6}\.ts\.net|sk-ant-[a-z0-9]/, f);
	assert.ok(existsSync(join(dir, "dist/ctl.sh")) && existsSync(join(dir, "dist/note")));
});

test("홈: 지금 노트와 보관한 노트가 카드로, 똑같은 사본은 한 번만", async () => {
	const cards = async () => ((await (await get("/api/home")).json()) as { cards: import("../shared/api.ts").Card[] }).cards;
	writeFileSync(NOW, "---\nview: 구조\nupdated: 2026-01-05 07:10\n---\n# 홈 시험\n- 가\n  - 나\n- 다\n");
	await until(async () => (await state()).text!.includes("홈 시험"));
	const before = await cards();
	assert.deepEqual({ ...before[0] }, { name: "", day: "2026-01-05", title: "홈 시험", branches: ["가", "다"], count: 3, picture: null });
	const text = file();
	await post("/api/keep", {});
	assert.equal((await cards()).length, before.length);
	assert.equal((await post("/api/new", { title: "" })).status, 200);
	const next = await cards();
	assert.equal(next.length, before.length + 1);
	const old = next.find((c) => c.title === "홈 시험")!;
	assert.ok(old.name.endsWith("홈 시험.md"));
	assert.equal(readFileSync(join(folder, "보관", old.name), "utf8"), text);
	assert.equal((await get(`/api/picture?name=${encodeURIComponent("없는.md")}`)).status, 404);
	assert.equal((await get("/api/home", {})).status, 403);
});

test("노트 하나는 언제나 하나: 열고 고치고 보관하기를 되풀이해도", async () => {
	const kept = join(folder, "보관");
	const names = () => readdirSync(kept).filter((n) => n.includes("한 벌")).map((n) => n.normalize("NFC"));
	const body = (n: string) => readFileSync(join(kept, n), "utf8");
	const cards = async () => ((await (await get("/api/home")).json()) as { cards: import("../shared/api.ts").Card[] }).cards.filter((c) => /한 벌/.test(c.title));
	const put = async (t: string) => {
		writeFileSync(NOW, t);
		await until(async () => (await state()).text === t);
	};
	await post("/api/new", { title: "한 벌" });
	await put(`${file()}- 처음\n`);
	assert.equal((await post("/api/new", { title: "" })).status, 200);
	const [name] = names();
	assert.doesNotMatch(body(name), /kept:/);
	const spares = () => (existsSync(join(dir, "data/kept-before")) ? readdirSync(join(dir, "data/kept-before")).length : 0);
	const had = spares();
	// by the screen and by the command, in turn; the file is changed by hand, by the page, by `note write`
	for (let i = 1; i <= 4; i++) {
		if (i % 2) await post("/api/open", { name });
		else note(["open", name]);
		assert.match(file(), /^kept: /m);
		if (i === 1) await put(`${file()}- 고침 ${i}\n`);
		else if (i === 3) assert.equal((await post("/api/write", { text: `${file()}- 고침 ${i}\n`, base: (await state()).rev })).status, 200);
		// the line left out of the whole text
		else note(["write"], `${file().replace(/^kept:.*\n/m, "")}- 고침 ${i}\n`);
		await until(async () => (await state()).text === file());
		assert.equal((await cards()).length, 1, "고치는 동안에도 카드 한 장");
		if (i % 2) await post("/api/keep", {});
		else note(["keep"]);
		await put(`${file()}- 보관 뒤 ${i}\n`);
		if (i % 2) note(["new"]);
		else await post("/api/new", { title: "" });
		await until(async () => (await state()).text === file());
		assert.deepEqual(names(), [name]);
		assert.equal((await cards()).length, 1);
		assert.match(body(name), new RegExp(`- 처음\\n[\\s\\S]*- 고침 ${i}\\n- 보관 뒤 ${i}\\n$`));
	}
	assert.equal(spares(), had + 8, "덮어쓰기 전 글이 볼트 밖에 남는다");

	// another title: still the same note
	await post("/api/open", { name });
	await put(file().replace("# 한 벌", "# 한 벌 새 제목"));
	note(["keep"]);
	assert.deepEqual(names(), [name]);
	// opened again while it is the running one: the newest words stay
	await put(`${file()}- 맨 끝\n`);
	note(["open", name]);
	assert.match(file(), /- 맨 끝/);

	// the kept file was changed elsewhere meanwhile: both stay
	writeFileSync(join(kept, name), "# 한 벌\n- 옵시디언에서\n");
	await put(`${file()}- 여기서\n`);
	note(["new"]);
	assert.equal(names().length, 2);
	assert.match(body(name), /옵시디언에서/);
	assert.match(body(names().find((n) => n !== name)!), /- 여기서/);

	// only the title is the same: another note, another file
	note(["new", "한", "벌"]);
	await put(`${file()}- 전혀 다른 글\n`);
	note(["new"]);
	assert.equal(names().length, 3);
	assert.match(body(name), /옵시디언에서/);

	// emptied by hand with the line left in, then another note with the same title
	await post("/api/open", { name });
	await put(file().replace(/# [\s\S]*$/, "# 새 생각\n")).catch(() => undefined);
	await until(() => !/^kept:/m.test(file()));
	await put(`${file().replace("새 생각", "한 벌")}- 또 다른 글\n`);
	note(["new"]);
	assert.equal(names().length, 4);
	assert.match(body(name), /옵시디언에서/);

	// back over the opening of another note: the words go to their own file
	await put("# 되돌림 한 벌\n- 하나\n");
	await post("/api/open", { name });
	await until(async () => /옵시디언에서/.test((await state()).text ?? ""));
	note(["undo"]);
	await until(async () => /되돌림 한 벌/.test((await state()).text ?? ""));
	await put(`${file()}- 둘\n`);
	note(["new"]);
	assert.equal(names().length, 5);
	assert.match(body(name), /옵시디언에서/);
	assert.match(body(names().find((n) => n.includes("되돌림"))!), /- 하나\n- 둘\n$/);

	// what the phone could not put in never goes over a file
	const n = readdirSync(kept).length;
	await post("/api/open", { name });
	await post("/api/keep", { text: file().replace("옵시디언에서", "휴대폰의 글") });
	assert.equal(readdirSync(kept).length, n + 1);
	assert.match(body(name), /옵시디언에서/);
});
