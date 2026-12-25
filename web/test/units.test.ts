import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { entryLines, withEntry } from "../../src/morning/do-model.ts";
import { DaySync, type Box, changedPrefs } from "../client/sync.ts";
import { Changed, cleanPath, Disk } from "../server/disk.ts";
import { entryOf, keepEntries, keepLines } from "../server/guard.ts";
import { mediaKey } from "../server/media.ts";
import { applySpan, mergeDay, spanOf } from "../shared/api.ts";

const D = "2026-12-25";
const read = (sum: string, from = 1, to = 12) => ({ title: "책", from, to, sum });

test("달라진 한 토막만 보낸다", () => {
	for (const [a, b] of [["", "가나"], ["가나다", "가다"], ["aaaa", "aaa"], ["aXb", "aYb"], ["같다", "같다"], ["😀a", "😁a"]]) assert.equal(applySpan(a, JSON.parse(JSON.stringify(spanOf(a, b)))), b);
	assert.equal(applySpan("abc", { at: 2, cut: 5, put: "" }), null);
	assert.equal(applySpan("abc", { at: -1, cut: 0, put: "" }), null);
});

test("두 화면에서 고친 하루를 합친다: 내가 바꾼 것만 내 것", () => {
	const base = { log: { vision: 1 }, must: "a", read: { title: "책", to: 1 } };
	const mine = { log: { vision: 1, goals: 1 }, must: "a", read: { title: "책", to: 9 } };
	const theirs = { log: { vision: 1, week: 1 }, must: "b", read: { title: "새 책", to: 1 }, later: ["read"] };
	assert.deepEqual(mergeDay<object>(base, mine, theirs), { log: { vision: 1, week: 1, goals: 1 }, must: "b", read: { title: "새 책", to: 9 }, later: ["read"] });
	assert.deepEqual(mergeDay<object>({ a: 1, b: 1 }, { b: 1 }, { a: 1, b: 2 }), { b: 2 });
});

const box = (): Box & { all: Map<string, string> } => {
	const all = new Map<string, string>();
	return { all, getItem: (k) => all.get(k) ?? null, setItem: (k, v) => void all.set(k, v), removeItem: (k) => void all.delete(k) };
};
test("미니에 닿지 못해도 휴대폰에 남고, 다시 열면 합쳐 보낸다", async () => {
	const b = box();
	const off = new DaySync({ date: D, rev: 1, day: { log: {}, must: "a" } }, b, async () => ({ status: 0, body: null }));
	off.set({ log: {}, must: "a", read: read("쓴 것") });
	assert.equal(await off.flush(), false);
	off.stop();
	const sent: unknown[] = [];
	const on = new DaySync({ date: D, rev: 2, day: { log: {}, must: "b" } }, b, async (_p, v) => (sent.push(v), { status: 200, body: { rev: 3 } }));
	assert.deepEqual(on.day, { log: {}, must: "b", read: read("쓴 것") });
	assert.equal(await on.flush(), true);
	assert.deepEqual(sent, [{ date: D, rev: 2, day: { log: {}, must: "b", read: read("쓴 것") } }]);
	assert.equal(on.dirty, false);
	on.stop();
});
test("차례가 어긋나면 합쳐서 다시 보낸다", async () => {
	const replies = [{ status: 409, body: { date: D, rev: 5, day: { log: { goals: { state: "done", sec: 1 } } } } }, { status: 200, body: { rev: 6 } }];
	const sent: { rev: number; day: unknown }[] = [];
	const s = new DaySync({ date: D, rev: 1, day: { log: {} } }, box(), async (_p, v) => (sent.push(v as never), replies.shift()!));
	s.set({ log: {}, must: "x" });
	assert.equal(await s.flush(), true);
	assert.deepEqual(sent[1], { date: D, rev: 5, day: { log: { goals: { state: "done", sec: 1 } }, must: "x" } });
	s.stop();
});
test("바뀐 고른 것만 보낸다", () => {
	const a = { readTitle: "a", readBook: null, askWiki: "", heard: ["1"] };
	assert.deepEqual(changedPrefs(a, { ...a, heard: ["1", "2"] }), { heard: ["1", "2"] });
	assert.deepEqual(changedPrefs(a, { ...a }), {});
});

test("독서 노트: 플러그인이 쓴 오늘 글은 남고, 아는 글은 새로 쓴다", () => {
	const theirs = withEntry(null, read("플러그인 글"), D);
	const next = withEntry(theirs, read("웹 글", 12, 20), D);
	const kept = keepEntries(theirs, next, D, []);
	assert.ok(kept.text.includes("플러그인 글") && kept.text.includes("웹 글"));
	assert.equal(kept.mine, entryOf(next, D));
	// the next save of the web changes only its own entry, although the plugin's writer takes the first one
	const again = keepEntries(kept.text, withEntry(kept.text, read("웹 글 고침", 12, 20), D), D, [kept.mine]);
	assert.ok(again.text.includes("플러그인 글") && again.text.includes("웹 글 고침"));
	assert.equal(again.text.match(/### 요약/g)?.length, 2);
	// Obsidian after that: its writer takes the first entry of the day, which is its own
	const plugin = withEntry(again.text, read("플러그인 새 글"), D);
	assert.ok(plugin.includes("플러그인 새 글") && plugin.includes("웹 글 고침") && !plugin.includes("플러그인 글\n"));
	// the web's day began from what Obsidian had: one entry goes on
	const one = keepEntries(theirs, next, D, [entryLines(read("플러그인 글"), D).join("\n")]);
	assert.equal(one.text, next);
	// other days are never touched
	const old = withEntry(null, read("어제 글"), "2026-12-24");
	const both = withEntry(old, read("오늘 글"), D);
	assert.equal(keepEntries(old, both, D, []).text, both);
});
test("바퀴 기록: 남이 쓴 오늘 줄은 남는다", () => {
	const line = (t: string) => `- 아침 독서: 《${t}》 1→9쪽 (8쪽)`;
	const page = (l: string[]) => ["# 기록", "", "### 2026-12-24", line("가"), "", `### ${D}`, ...l, ""].join("\n");
	assert.equal(keepLines(page([line("나")]), page([line("다")]), D, []).text, page([line("나"), line("다")]));
	assert.equal(keepLines(page([line("나")]), page([line("다")]), D, [line("나")]).text, page([line("다")]));
	assert.equal(keepLines(null, page([line("다")]), D, []).mine, line("다"));
});

test("디스크: 읽은 것과 다르면 쓰지 않고, 한 파일은 차례로", async () => {
	const root = mkdtempSync(join(tmpdir(), "mw-disk-"));
	const d = new Disk(root);
	await d.change("a/b.md", () => "1");
	await Promise.all(Array.from({ length: 20 }, () => d.change("a/b.md", (t) => String(Number(t) + 1))));
	assert.equal(readFileSync(join(root, "a/b.md"), "utf8"), "21");
	await assert.rejects(
		d.change("a/b.md", () => {
			writeFileSync(join(root, "a/b.md"), "옵시디언이 쓴 새 글");
			return "x";
		}),
		(e: unknown) => e instanceof Changed && e.now === "옵시디언이 쓴 새 글",
	);
	assert.equal(readFileSync(join(root, "a/b.md"), "utf8"), "옵시디언이 쓴 새 글");
	for (const p of ["../x", "a/../../x", "/x", "a//b", ".x/y", "a\\b", "a/b\u0000", "", "가".normalize("NFD")]) assert.equal(cleanPath(p), "", JSON.stringify(p));
	await assert.rejects(d.change("../x.md", () => "x"));
});

test("자료: 쓰는 자리의 열쇠만", () => {
	for (const k of ["private/projects/morning/room-1.jpg", "private/projects/morning/day/1225.jpg", "private/projects/morning/music-focus.m4a", "private/projects/news/2026/12/a b.png", "private/projects/english/listen/5L5Rwz0dQz4.m4a"]) assert.ok(mediaKey(k), k);
	for (const k of ["private/projects/P-20261028-1/x.pdf", "private/projects/news/a.pdf", "private/projects/news/../P-1/a.png", "private/projects/morning/x.txt", "public/a.png", ""]) assert.ok(!mediaKey(k), k);
});
