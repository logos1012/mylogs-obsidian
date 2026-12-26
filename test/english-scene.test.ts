/** 「오늘의 장면」: what today asks, ticking an expression, finishing a lesson, the first screen's numbers. All made up. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import { parseDeck, type Card } from "../src/english/model.ts";
import { activeDays, allTicked, askedCards, cheerOf, deckProgress, findSame, keyItems, splitKeys, streak, todayLeft } from "../src/english/today.ts";
import { patternOfDay } from "../src/morning/eng-model.ts";
import { parseRegistry } from "../src/morning/listen-model.ts";

const TODAY = "2026-01-08";
const deck = (name: "내 말" | "내 패턴" | "패턴" | "구동사", lines: string[]) => parseDeck(name, lines.join("\n"));
const MINE = deck("내 말", [
	"- 이따 알려 줄게 (card:: E-20260101-1) (from:: 단축어)", "  - I'll let you know later.", "  - 풀이: let ~ know",
	"- 아직 영어가 없는 것 (card:: E-20260101-2) (from:: 단축어)",
	"- 오늘 익힌 것 (card:: E-20260101-3) (learned:: 2026-01-08) (step:: 0) (next:: 2026-01-09) (from:: 단축어)", "  - Count me in.",
	"- 지난번에 익힌 것 (card:: E-20260101-4) (learned:: 2026-01-02) (step:: 1) (next:: 2026-01-08) (from:: 단축어)", "  - Give me a hand.",
	"- 물어본 것 (card:: E-20260101-5) (from:: 물어보기)", "  - Fair enough.",
]);
const PHRASAL = deck("구동사", ["- 포기하다 (card:: E-20260101-6)", "  - give up", "- 기다려 (card:: E-20260101-7) (learned:: 2026-01-01) (step:: 2) (next:: 2026-02-01)", "  - hang on"]);
const CARDS: Card[] = [...MINE, ...PHRASAL];
const SENTENCES = [{ from: 0, to: 1, text: "Hang on a second.", ko: "잠깐만." }];
const key = (en: string, ex = 1) => ({ en, ko: `${en} 뜻`, kind: "표현", ex });

test("궁금했던 표현: sent in and not studied yet, with the ones ticked today", () => {
	assert.deepEqual(askedCards(CARDS, TODAY).map((c) => c.back), ["I'll let you know later.", "Count me in."]);
});

test("핵심 표현: a card of the same English is the same expression", () => {
	const items = keyItems([key("Hang on"), key("Give up!"), key("pull it off"), key("hang on", 2)], SENTENCES, CARDS);
	assert.deepEqual(items.map((x) => [x.key.en, x.done, x.sentence?.text ?? ""]), [["Hang on", true, "Hang on a second."], ["Give up!", false, "Hang on a second."], ["pull it off", false, "Hang on a second."]]);
	assert.equal(findSame(CARDS, "  HANG   ON. ")!.id, "E-20260101-7");
	assert.equal(findSame(CARDS, ""), null);
});

test("more than eight: five are today's", () => {
	const n = (k: number) => Array.from({ length: k }, (_, i) => i);
	assert.deepEqual([splitKeys(n(8)).first.length, splitKeys(n(8)).rest.length, splitKeys(n(9)).first.length, splitKeys(n(9)).rest.length], [8, 0, 5, 4]);
});

test("the lesson is finished when everything of today's is ticked", () => {
	const done = keyItems([key("hang on")], SENTENCES, CARDS);
	const not = keyItems([key("give up")], SENTENCES, CARDS);
	assert.equal(allTicked([], done), true);
	assert.equal(allTicked([], not), false);
	assert.equal(allTicked(askedCards(CARDS, TODAY), done), false, "궁금했던 표현이 남았다");
	assert.equal(allTicked([], []), false, "핵심 표현이 없으면 「이 장면 끝」으로만");
	const nine = Array.from({ length: 9 }, (_, i) => ({ ...done[0], done: i < 5 }));
	assert.equal(allTicked([], nine), true, "더 보기의 것은 오늘 몫이 아니다");
});

test("오늘 할 것, counted", () => {
	const lessons = parseRegistry("## 교재\n- [A](https://youtu.be/aaaaaaaaaaa) (sec:: 60)\n").lessons;
	const items = keyItems([key("hang on"), key("give up")], SENTENCES, CARDS);
	assert.deepEqual(todayLeft(CARDS, TODAY, lessons, items, 0), { asked: 1, keys: 1, scene: 1, review: 1, beyond: 0 });
	assert.deepEqual(todayLeft(CARDS, TODAY, lessons.map((l) => ({ ...l, heard: TODAY })), items, 30), { asked: 1, keys: 0, scene: 0, review: 0, beyond: 1 });
});

test("쌓인 것: by deck, and the days in a row from cards, lessons and records", () => {
	assert.deepEqual(deckProgress(CARDS), [{ deck: "내 말", learned: 2, total: 5 }, { deck: "내 패턴", learned: 0, total: 0 }, { deck: "패턴", learned: 0, total: 0 }, { deck: "구동사", learned: 1, total: 2 }]);
	const record = "### 2026-01-06\n- 영어 스튜디오: 복습 2장(알았음 1 · 몰랐음 1), 새 카드 0장\n\n### 2026-01-05\n- 다른 기록\n";
	const lessons = parseRegistry("## 교재\n- [A](https://youtu.be/aaaaaaaaaaa) (heard:: 2026-01-07)\n").lessons;
	const days = activeDays(CARDS, lessons, [record]);
	assert.ok(days.has("2026-01-06") && days.has("2026-01-07") && !days.has("2026-01-05"));
	assert.equal(streak(days, TODAY), 3);
	assert.equal(streak(days, "2026-01-09"), 3, "오늘 아직 안 했어도 어제까지의 줄은 이어져 있다");
	assert.equal(streak(days, "2026-01-10"), 0);
	const lines = ["a", "b", "c"];
	assert.equal(cheerOf(lines, TODAY), cheerOf(lines, TODAY));
	assert.notEqual(cheerOf(lines, TODAY), cheerOf(lines, "2026-01-09"));
});

test("내 패턴: a deck like 패턴, taken first for 오늘의 패턴", () => {
	const PAT = deck("패턴", ["- 결국 ~했다 (card:: E-20260101-8)", "  - I ended up ~ing"]);
	const OWN = deck("내 패턴", ["---", "type: english-deck", "deck: 내 패턴", "---", "- ~할 참이었어 (card:: E-20260101-9)", "  - I was about to ~", "  - 예: I was about to call. (전화하려던 참이었어.)", "  - 팁: 막 하려던 때"]);
	assert.deepEqual([OWN[0].deck, OWN[0].back, OWN[0].notes.length], ["내 패턴", "I was about to ~", 2]);
	assert.equal(patternOfDay([...PAT, ...OWN], TODAY)!.card.back, "I was about to ~");
	assert.equal(patternOfDay(PAT, TODAY)!.card.back, "I ended up ~ing", "없으면 없는 대로");
});

// ───────── the writes, against a vault in memory ─────────

const stub = `
class TFile { constructor(path) { this.path = path; } }
const known = { TFile, normalizePath: (p) => p, moment: () => ({ format: () => "${TODAY}" }) };
module.exports = new Proxy(known, { get: (t, k) => (k in t ? t[k] : class {}), has: () => true });
`;
const out = await build({
	stdin: { contents: `export * from "./src/english/store.ts"; export { TFile } from "obsidian";`, resolveDir: resolve(import.meta.dirname, "..") },
	bundle: true, format: "cjs", platform: "node", write: false, logLevel: "silent",
	plugins: [{ name: "mock-obsidian", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" })); b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: stub, loader: "js" })); } }],
});
const mod = { exports: {} as Record<string, never> };
new Function("require", "module", "exports", out.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
const store = mod.exports as unknown as typeof import("../src/english/store.ts") & { TFile: new (p: string) => object };

const LIST = "E/99 작업실/듣기 목록.md";
const A = "aaaaaaaaaaa";
const B = "bbbbbbbbbbb";
const list = ["## 넣을 링크", "", "## 교재 (2개)", `- [A](https://youtu.be/${A}) (sec:: 60) (state:: ready) [[a|교재]]`, `- [B](https://youtu.be/${B}) (sec:: 60) (state:: ready) [[b|교재]]`, ""].join("\n");

function vaultOf(files: Record<string, string>, heard: string[] = []) {
	const kept = new Map<string, unknown>();
	const io = { locked: false, saved: 0 };
	const at = (p: string) => (p in files ? Object.assign(new store.TFile(p), { path: p }) : null);
	const app = {
		vault: {
			getAbstractFileByPath: at,
			cachedRead: async (f: { path: string }) => files[f.path],
			process: async (f: { path: string }, fn: (t: string) => string) => {
				if (io.locked) throw new Error("locked");
				return (files[f.path] = fn(files[f.path]));
			},
			create: async (p: string, t: string) => (files[p] = t),
		},
		loadLocalStorage: (k: string) => kept.get(k) ?? null,
		saveLocalStorage: (k: string, v: unknown) => kept.set(k, v),
	};
	const h = { app, settings: { morning: { heard }, morningDays: { "2026-01-03": { log: {}, eng: { clip: A, heard: true } } } }, saveSettingsQuiet: async () => void io.saved++ };
	return { h: h as never, settings: h.settings, files, io };
}
const element = { id: "F-10", name: "영어 공부", folder: "E", fields: {} } as never;

test("the old settings' heard moves into the list once, with the day of the morning's record", async () => {
	const v = vaultOf({ [LIST]: list }, [A, B, "zzzzzzzzzzz"]);
	const r = await store.loadRegistry(v.h, element, TODAY);
	assert.deepEqual(r.lessons.map((l) => l.heard), ["2026-01-03", "2026-01-07"]);
	assert.deepEqual(v.settings.morning.heard, ["zzzzzzzzzzz"], "목록에 없는 것은 남겨 둔다");
	assert.equal(v.io.saved, 1);
	// taken off by hand, and the web's server still says it: not written again
	v.files[LIST] = list;
	v.settings.morning.heard = [A];
	assert.equal((await store.loadRegistry(v.h, element, TODAY)).lessons[0].heard, "");
});

test("a mark that cannot be written waits on the device", async () => {
	const v = vaultOf({ [LIST]: list });
	v.io.locked = true;
	await store.markHeard(v.h, element, A, TODAY);
	assert.equal(v.files[LIST], list);
	assert.equal((await store.loadRegistry(v.h, element, TODAY)).lessons[0].heard, TODAY);
	v.io.locked = false;
	await store.loadRegistry(v.h, element, TODAY);
	assert.ok(v.files[LIST].includes(`(heard:: ${TODAY})`));
});
