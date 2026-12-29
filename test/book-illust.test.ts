import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StateEffect, StateField } from "@codemirror/state";
import { bookState, fileText } from "../src/book/state.ts";
import { generateImage } from "../src/book/illust-draw.ts";
import { IllustFlow } from "../src/book/illust-flow.ts";
import {
	addRecord, addRef, composePrompt, creditNote, DEFAULT_STYLE, defaultSettings, findRecord, illustArgs, MAX_RECORDS, MAX_REFS, parseProposals, parseScene, parseSettings,
	promptRequest, proposalRequest, refreshPrompt, removeRef, serialiseSettings, withoutAddresses, type ArtRecord,
} from "../src/book/illust-model.ts";
import { findPlace, keepingCursor, placePicture, subjectAt, subjectOfLine } from "../src/book/illust-place.ts";
import { IllustSession, type SessionDeps } from "../src/book/illust-session.ts";

const LINK = "s3://test-bucket/private/projects/a/book/new.png";
const OLD = "s3://test-bucket/private/projects/a/book/old.png";
const rec = (n: number): ArtRecord => ({ kind: "illustration", link: `s3://b/private/projects/a/book/${n}.png`, prompt: `p${n}`, proposal: "장면", model: "m", date: "2026-12-29" });

test("삽화 설정: 노트로 쓰고 다시 읽으면 같고, 없으면 기본값", () => {
	assert.deepEqual(parseSettings(null), defaultSettings());
	const s = addRecord({ ...defaultSettings(), style: "선화\n두 줄 ``` 도", notes: "안경", aspect: "1:1", refs: [OLD] }, rec(1));
	const note = serialiseSettings(s);
	assert.ok(note.startsWith("---\ntype: book-illustration\n---\n"));
	assert.deepEqual(parseSettings(note), s);
	assert.deepEqual(parseSettings(note.replaceAll("\n", "\r\n")), s);
});

test("삽화 설정: 못 읽는 노트는 덮어쓰지 않게 던지고, 이상한 값은 버린다", () => {
	assert.throws(() => parseSettings("# 내가 고친 글"), /읽지 못했어요/);
	assert.throws(() => parseSettings("```json\n{ 깨짐\n```"), /읽지 못했어요/);
	const s = parseSettings('```json\n{"style":" ","model":"--x","aspect":"7:7","refs":["https://a/b.png","s3://b/k"],"records":[{"link":"x"}]}\n```');
	assert.deepEqual([s.style, s.model, s.aspect, s.refs, s.records], [DEFAULT_STYLE, "gpt_image_2_5", "3:2", ["s3://b/k"], []]);
});

test("프롬프트 기록은 상한까지, 같은 그림은 하나", () => {
	let s = defaultSettings();
	for (let i = 0; i < MAX_RECORDS + 5; i++) s = addRecord(s, rec(i));
	assert.equal(s.records.length, MAX_RECORDS);
	assert.equal(s.records[0].prompt, "p5");
	s = addRecord(s, { ...rec(10), prompt: "새" });
	assert.equal(s.records.length, MAX_RECORDS);
	assert.equal(findRecord(s, rec(10).link)!.prompt, "새");
});

test("기준 그림은 네 장까지", () => {
	let s = defaultSettings();
	for (let i = 0; i < MAX_REFS; i++) s = addRef(s, `s3://b/${i}`);
	assert.equal(addRef(s, "s3://b/0"), s);
	assert.throws(() => addRef(s, "s3://b/9"), /4장/);
	assert.equal(removeRef(s, "s3://b/0").refs.length, 3);
});

test("프롬프트: 톤, 고정 메모, 글자 금지가 늘 붙고 설정이 바뀌면 다시 맞춘다", () => {
	const s = { ...defaultSettings(), style: "ink\nlines", notes: "no cats" };
	const p = composePrompt("a man\nwaters a pot", s);
	assert.match(p, /^Scene: a man waters a pot\n\nStyle: ink lines\nAlways follow: no cats\nDo not put any text/);
	assert.ok(!p.includes("reference images"));
	assert.ok(composePrompt("x", { ...s, refs: [OLD] }).includes("reference images only for drawing style"));
	assert.match(refreshPrompt(p, { ...s, style: "pencil" }), /^Scene: a man waters a pot\n\nStyle: pencil\n/);
	assert.equal(refreshPrompt("my own words", s), "my own words");
});

test("AI 부탁: 지금까지의 고른 것과 수정 요청이 이어진다", () => {
	const ask = { subject: "물 주기", wish: "", settings: defaultSettings(), rounds: [{ proposals: ["가", "나", "다"], picked: "나", request: "인물은 한 명만" }] };
	const p = proposalRequest(ask);
	for (const w of ["[대목]\n물 주기", "글쓴이가 고른 것: 나", "인물은 한 명만", '{"proposals"']) assert.ok(p.includes(w), w);
	assert.ok(!p.includes("[글쓴이의 바람]"));
	const q = promptRequest(ask, "화분 앞의 사람");
	assert.ok(q.includes("화분 앞의 사람") && q.includes("인물은 한 명만") && q.includes('{"prompt"'));
});

test("제안 읽기: 앞뒤 말, 코드 블록, 중괄호가 섞여도", () => {
	assert.deepEqual(parseProposals('좋아요 {참고} 아래예요.\n```json\n{"proposals":["하나 } 둘",{"text":"셋"},""]}\n```\n더 필요하면 {말해} 주세요.'), ["하나 } 둘", "셋"]);
	assert.deepEqual(parseProposals('["a","b","c","d"]'), ["a", "b", "c"]);
	assert.deepEqual(parseProposals("제안이에요.\n1. **화분** 앞의 사람\n2) 시든 잎\n3. 물뿌리개"), ["화분 앞의 사람", "시든 잎", "물뿌리개"]);
	assert.throws(() => parseProposals("모르겠어요"));
	assert.equal(parseScene('네. {"prompt":"a  pot"} 끝'), "a pot");
	assert.equal(parseScene("A man waters a pot."), "A man waters a pot.");
	assert.throws(() => parseScene("못 하겠어요"));
});

test("Higgsfield 인자: 기준 그림은 --image 파일로, 모델마다 다른 값", () => {
	assert.deepEqual(illustArgs({ model: "gpt_image_2_5", aspect: "3:2" }, ["/t/ref-1.png", "/t/ref-2.jpg"]), ["generate", "create", "gpt_image_2_5", "--aspect_ratio", "3:2", "--quality", "medium", "--resolution", "1k", "--wait", "--json", "--image", "/t/ref-1.png", "--image", "/t/ref-2.jpg"]);
	assert.deepEqual(illustArgs({ model: "nano_banana_flash", aspect: "1:1" }, []), ["generate", "create", "nano_banana_flash", "--aspect_ratio", "1:1", "--wait", "--json"]);
	assert.match(creditNote("gpt_image_2_5"), /0\.5크레딧/);
	assert.match(creditNote("other_model"), /모델마다/);
	assert.equal(withoutAddresses("실패 https://x.test/a.png?X-Amz-Signature=1 끝"), "실패 (주소) 끝");
});

const DOC = "# 제목\n\n첫 문단 **굵게**.\n%%퇴고: 비밀 %%\n\n> [!info]- 쓰기 메모\n> 숨길 말\n\n- 하나\n- 둘\n\n[그림: 물 주는 때]\n\n![옛 설명|60%](" + OLD + ")\n";
const state = (anchor = 0, head = anchor) => {
	const s = bookState(DOC, "\n");
	return s.update({ selection: { anchor, head } }).state;
};
const at = (words: string) => DOC.indexOf(words);

test("대목: 커서 문단이나 고른 글, 메모는 빼고", () => {
	assert.equal(subjectAt(state(at("첫 문단"))).subject, "첫 문단 굵게.");
	const list = subjectAt(state(at("하나")));
	assert.equal(list.subject, "하나\n둘");
	assert.equal(list.anchor.text, "- 둘");
	const picked = subjectAt(state(at("문단"), at("- 둘") + 3)).subject;
	assert.ok(picked.includes("문단") && picked.includes("둘") && !picked.includes("숨길") && !picked.includes("비밀"));
	const slot = subjectOfLine(state(), at("[그림"))!;
	assert.deepEqual([slot.wish, slot.subject, slot.anchor.kind], ["물 주는 때", "하나\n둘", "slot"]);
	const fig = subjectOfLine(state(), at("![옛"))!;
	assert.deepEqual([fig.target, fig.caption, fig.anchor.kind], [OLD, "옛 설명", "figure"]);
});

test("원고에 넣기: 문단 아래, 빈 칸 자리, 있던 그림 자리", () => {
	const put = (s: ReturnType<typeof state>, kind: "paragraph" | "slot" | "figure", pos: number) => fileText(s.update(placePicture(s, kind, pos, LINK, "새 [설명]")!).state);
	const md = `![새 ［설명］](${LINK})`;
	assert.equal(put(state(), "paragraph", at("첫 문단")), DOC.replace("%%퇴고: 비밀 %%", `%%퇴고: 비밀 %%\n\n${md}`));
	assert.equal(put(state(), "slot", at("[그림")), DOC.replace("[그림: 물 주는 때]", md));
	assert.equal(put(state(), "figure", at("![옛")), DOC.replace(`![옛 설명|60%](${OLD})`, `![새 ［설명］|60%](${LINK})`));
	assert.equal(placePicture(state(), "figure", 0, LINK, ""), null);
});

test("넣을 때 커서는 글쓴이가 있는 곳에 둔다", () => {
	const after = (cursor: number, kind: "paragraph" | "figure", target: number) => {
		const s = state(cursor);
		const next = s.update(keepingCursor(s, placePicture(s, kind, target, LINK, "새")!, target)).state;
		return { line: next.doc.lineAt(next.selection.main.head).text, head: next.selection.main.head };
	};
	// elsewhere, and at the end of the very paragraph
	assert.equal(after(at("하나"), "paragraph", at("첫 문단")).line, "- 하나");
	assert.equal(after(at("%%퇴고") - 1, "paragraph", at("첫 문단")).line, "첫 문단 **굵게**.");
	assert.equal(after(at("제목"), "figure", at("![옛")).line, "# 제목");
});

test("그리는 동안 글이 바뀌어도 자리를 따라가고, 없어지면 null", () => {
	const s = state();
	const anchor = subjectOfLine(s, at("[그림"))!.anchor;
	const pos = at("[그림");
	const pin = StateField.define<number>({ create: () => pos, update: (p, tr) => (tr.docChanged ? tr.changes.mapPos(p, 1) : p) });
	const pinned = s.update({ effects: StateEffect.appendConfig.of(pin) }).state;
	const grown = pinned.update({ changes: { from: at("첫 문단"), insert: "새 줄\n\n" }, filter: false }).state;
	const found = findPlace(grown, anchor, grown.field(pin))!;
	assert.equal(grown.doc.lineAt(found).text, "[그림: 물 주는 때]");
	assert.equal(findPlace(grown, anchor), found);
	const gone = pinned.update({ changes: { from: pos, to: pos + anchor.text.length }, filter: false }).state;
	assert.equal(findPlace(gone, anchor, gone.field(pin)), null);
	const para = subjectAt(state(at("첫 문단"))).anchor;
	const reworded = pinned.update({ changes: { from: at("첫 문단"), to: at("첫 문단") + 1, insert: "한" }, filter: false }).state;
	assert.equal(findPlace(reworded, para), null);
});

test("넣을 문단을 고치거나 지우면 다시 고르게 한다. 옮긴 문단은 따라간다", () => {
	const s = state();
	const anchor = subjectAt(state(at("첫 문단"))).anchor;
	const pos = at("첫 문단");
	assert.equal(findPlace(s, anchor, pos), pos);
	const edited = s.update({ changes: { from: pos, insert: "덧" }, filter: false }).state;
	assert.equal(findPlace(edited, anchor, pos), null);
	const removed = s.update({ changes: { from: pos, to: pos + anchor.text.length }, filter: false }).state;
	assert.equal(findPlace(removed, anchor, pos), null);
	const moved = removed.update({ changes: { from: removed.doc.length, insert: "\n" + anchor.text }, filter: false }).state;
	assert.equal(moved.doc.lineAt(findPlace(moved, anchor, pos)!).text, anchor.text);
	// two alike and the followed one gone: no guess
	const twice = moved.update({ changes: { from: moved.doc.length, insert: "\n\n" + anchor.text }, filter: false }).state;
	assert.equal(findPlace(twice, anchor, pos), null);
});

function flowOf(over: Partial<SessionDeps> = {}) {
	const { s } = fake(over);
	const flow = new IllustFlow("p/p.md", { path: "p/a/01.md", anchor: { kind: "paragraph", line: 0, text: "x" }, pin: null }, s, { subject: "물 주기" }, () => undefined);
	return { flow, s };
}

test("칸의 상태: 손대지 않았는지, 결과가 기다리는지", async () => {
	const { flow, s } = flowOf();
	assert.deepEqual([flow.untouched, flow.pending], [true, false]);
	s.wish = "웃긴 장면";
	assert.equal(flow.untouched, false);
	s.chosen = "가";
	s.prompt = "a pot";
	assert.ok(await flow.run("draw", () => s.draw()));
	flow.arrived();
	assert.deepEqual([flow.pending, flow.page, flow.caption], [true, "result", "가"]);
	// a new proposal renames the picture only while the writer has not written the caption
	s.chosen = "나";
	flow.arrived();
	assert.equal(flow.caption, "나");
	flow.caption = "내 설명";
	s.chosen = "다";
	flow.arrived();
	assert.equal(flow.caption, "내 설명");
	flow.discard();
	assert.deepEqual([flow.pending, flow.page], [false, "prompt"]);
});

test("칸의 상태: 멈춘 일의 끝은 다음 일을 건드리지 않는다", async () => {
	const jobs: ((url: string) => void)[] = [];
	const { flow, s } = flowOf({ generate: () => new Promise((r) => jobs.push(r)) });
	s.prompt = "a pot";
	const tick = () => new Promise((r) => setImmediate(r));
	const first = flow.run("draw", () => s.draw());
	await tick();
	flow.stop();
	const second = flow.run("draw", () => s.draw());
	await tick();
	jobs[0]("https://cdn.test/late.png");
	assert.equal(await first, false);
	assert.equal(flow.waiting, "draw");
	jobs[1]("https://cdn.test/a.png");
	assert.ok(await second);
	assert.equal(flow.waiting, "");
});

test("다시 그리기가 실패해도 먼저 그린 그림은 남는다", async () => {
	let n = 0;
	const { flow, s } = flowOf({
		download: async () => {
			if (n++) throw new Error("못 받음");
			return { bytes: new ArrayBuffer(3), type: "image/png" };
		},
	});
	s.prompt = "a pot";
	await flow.run("draw", () => s.draw());
	assert.equal(await flow.run("draw", () => s.draw()), false);
	assert.deepEqual([s.picture?.bytes.byteLength, s.unfetched, flow.problem], [3, true, "못 받음"]);
	flow.discard();
	assert.deepEqual([s.picture?.bytes.byteLength, s.unfetched, flow.page], [3, false, "result"]);
});

function fake(over: Partial<SessionDeps> = {}) {
	const asked: string[] = [];
	const jobs: string[] = [];
	const deps: SessionDeps = {
		settings: async () => defaultSettings(),
		ask: async (p) => (asked.push(p), p.includes('{"prompt"') ? '{"prompt":"a pot"}' : '{"proposals":["가","나","다"]}'),
		generate: async (_s, prompt) => (jobs.push(prompt), "https://cdn.test/a.png"),
		download: async () => ({ bytes: new ArrayBuffer(2), type: "image/png" }),
		...over,
	};
	const s = new IllustSession(deps);
	s.subject = "물 주기";
	return { s, asked, jobs };
}

test("흐름: 제안, 수정, 프롬프트, 그리기, 버리기", async () => {
	const { s, asked, jobs } = fake();
	await s.propose();
	s.chosen = "나";
	await s.propose("더 단순하게");
	assert.ok(asked[1].includes("더 단순하게") && asked[1].includes("글쓴이가 고른 것: 나"));
	assert.equal(s.rounds.length, 1);
	await assert.rejects(s.writePrompt(), /골라/);
	s.chosen = "다";
	await s.writePrompt();
	assert.match(s.prompt, /^Scene: a pot\n/);
	assert.ok(await s.draw());
	assert.equal(jobs[0], s.prompt);
	assert.ok(s.picture);
	s.discard();
	assert.equal(s.picture, null);
});

test("흐름: 설정을 바꾸면 프롬프트를 다시 맞추고, 그대로면 손댄 글을 둔다", async () => {
	let style = "선화";
	const { s } = fake({ settings: async () => ({ ...defaultSettings(), style }) });
	s.chosen = "가";
	await s.writePrompt();
	s.prompt += " extra";
	await s.refresh();
	assert.ok(s.prompt.endsWith(" extra"));
	style = "연필";
	await s.refresh();
	assert.match(s.prompt, /Style: 연필/);
});

test("흐름: 연락처는 보내지 않는다", async () => {
	const { s, asked, jobs } = fake();
	s.subject = "연락은 010-1234-5678";
	await assert.rejects(s.propose(), /전화번호/);
	s.prompt = "mail a@b.co";
	await assert.rejects(s.draw(), /이메일/);
	assert.equal(asked.length + jobs.length, 0);
});

test("흐름: 멈추면 결과를 버리고, 도는 중에는 두 번 시작하지 않는다", async () => {
	let done!: (url: string) => void;
	let starts = 0;
	const { s } = fake({ generate: () => new Promise((r) => (starts++, (done = r))) });
	s.prompt = "a pot";
	const first = s.draw();
	assert.equal(await s.draw(), false);
	await new Promise((r) => setImmediate(r));
	s.cancel();
	done("https://cdn.test/late.png");
	assert.equal(await first, false);
	assert.deepEqual([starts, s.picture, s.unfetched, s.busy], [1, null, false, false]);
});

test("흐름: 받기에 실패하면 새로 그리지 않고 다시 받는다", async () => {
	let tries = 0;
	const { s, jobs } = fake({
		download: async () => {
			if (!tries++) throw new Error("못 받음 https://cdn.test/a.png");
			return { bytes: new ArrayBuffer(1), type: "image/png" };
		},
	});
	s.prompt = "a pot";
	await assert.rejects(s.draw(), /못 받음 \(주소\)/);
	assert.ok(s.unfetched);
	assert.ok(await s.fetchResult());
	assert.equal(jobs.length, 1);
});

test("그리기: 기준 그림을 볼트 밖 임시 파일로 넘기고 지운다", async () => {
	const tmp = mkdtempSync(join(tmpdir(), "illust-test-"));
	try {
		const settings = { ...defaultSettings(), refs: ["s3://b/1", "s3://b/2"] };
		let seen: string[] = [];
		const load = async (link: string) => ({ bytes: new TextEncoder().encode(link).buffer as ArrayBuffer, type: link.endsWith("1") ? "image/png" : "image/jpeg" });
		const url = await generateImage("higgs", settings, "a pot", new AbortController().signal, {
			tmp,
			load,
			run: async (_cli, args, prompt) => {
				seen = args.filter((_, i) => args[i - 1] === "--image");
				assert.equal(prompt, "a pot");
				assert.equal(readFileSync(seen[0], "utf8"), "s3://b/1");
				return { url: "https://cdn.test/a.png", job: "j" };
			},
		});
		assert.equal(url, "https://cdn.test/a.png");
		assert.deepEqual(seen.map((f) => f.split("/").pop()), ["ref-1.png", "ref-2.jpg"]);
		assert.ok(!existsSync(seen[0]));
		// cancelled while the references load, or one is missing: no job
		let ran = 0;
		const run = async () => (ran++, { url: "", job: "" });
		const ctl = new AbortController();
		await assert.rejects(generateImage("higgs", settings, "p", ctl.signal, { tmp, run, load: async (l) => (ctl.abort(), load(l)) }), /멈췄/);
		await assert.rejects(generateImage("higgs", settings, "p", new AbortController().signal, { tmp, run, load: async () => Promise.reject(new Error("403")) }), /기준 그림 1/);
		assert.equal(ran, 0);
		assert.deepEqual(readdirSync(tmp), []);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});
