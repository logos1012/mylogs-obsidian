import { test } from "node:test";
import assert from "node:assert/strict";
import { createNotebook, importSource, loadNotebook, markHighlight, askOnHighlight, answerHighlight, type FsEntry, type StudyFs } from "../src/study/store.ts";
import { addLink, createThought, loadDash, parseLinks, removeLink, sessionInfo } from "../src/study/dash.ts";
import { splitFrontmatter } from "../src/study/model.ts";

/** A vault in a Map. */
function fakeFs(): StudyFs & { files: Map<string, string | ArrayBuffer>; folders: Set<string> } {
	const files = new Map<string, string | ArrayBuffer>();
	const folders = new Set<string>();
	const addParents = (p: string) => {
		const parts = p.split("/");
		for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
	};
	return {
		files,
		folders,
		exists: (p) => files.has(p) || folders.has(p),
		read: async (p) => {
			const t = files.get(p);
			if (typeof t !== "string") throw new Error(`없음: ${p}`);
			return t;
		},
		write: async (p, t) => {
			addParents(p);
			files.set(p, t);
		},
		process: async (p, fn) => {
			const t = files.get(p);
			if (typeof t !== "string") throw new Error(`없음: ${p}`);
			files.set(p, fn(t));
		},
		mkdir: async (p) => {
			addParents(p);
			folders.add(p);
		},
		writeBinary: async (p, d) => {
			addParents(p);
			files.set(p, d);
		},
		under: async (prefix) => {
			const out: FsEntry[] = [];
			for (const f of folders) if (f === prefix || f.startsWith(`${prefix}/`)) out.push({ path: f, folder: true });
			for (const [p, t] of files) {
				if (p !== prefix && !p.startsWith(`${prefix}/`)) continue;
				out.push({ path: p, folder: false, fm: typeof t === "string" && p.endsWith(".md") ? splitFrontmatter(t).fm : undefined });
			}
			return out;
		},
		rename: async (a, b) => {
			const t = files.get(a);
			if (t === undefined) throw new Error(`없음: ${a}`);
			files.delete(a);
			addParents(b);
			files.set(b, t);
		},
		trash: async (p) => void files.delete(p),
	};
}

const SESSION = "## 세션 정보\n\n- 세션: SNR302 · Senior Leaders · Artificial Intelligence · 300 – Advanced\n- 방송: 2026-12-01 02:00 KST (예정 60분, 영상 62분)\n- 발표: Dr. Matt Wood (Chief AI and Tech Officer, AWS)\n- 소개: 설명\n\n";

async function setup() {
	const fs = fakeFs();
	const info = await createNotebook(fs, "13 Study", "re:Invent 2026", "🎓", "2026-12-03");
	const mk = async (track: string, title: string, sid: string) => {
		const r = await importSource(fs, { notebook: info.path, folder: `${info.path}/01 자료/${track}`, origin: `${sid}.vtt`, today: "2026-12-03", title, result: { kind: "video", title, blocks: [{ id: "t-5", label: "00:05", text: "Hello there" }], check: false, notes: [] } });
		const t = fs.files.get(r.path) as string;
		fs.files.set(r.path, t.replace("## 정리본", `${SESSION.replace("SNR302", sid)}## 정리본`));
		return r.path;
	};
	const a = await mk("Senior Leaders", "첫 세션", "SNR302");
	await mk("Keynote", "키노트", "KEY001");
	const hid = await markHighlight(fs, a, "t-5", 0, 5, "2026-12-03");
	await askOnHighlight(fs, a, hid, "무슨 뜻이야?");
	await answerHighlight(fs, a, hid, "인사말이에요.");
	const nb = await loadNotebook(fs, info);
	return { fs, info, nb, a };
}

test("session info lines are read; the 세션 정보 section does not disturb the note", async () => {
	const { fs, a } = await setup();
	const text = fs.files.get(a) as string;
	const i = sessionInfo(splitFrontmatter(text).body);
	assert.equal(i["세션"].split("·")[0].trim(), "SNR302");
	assert.match(i["방송"], /영상 62분/);
	assert.match(i["발표"], /Matt Wood/);
});

test("dashboard: counts, tracks (리서치 last), recent questions, groups", async () => {
	const { fs, nb } = await setup();
	await importSource(fs, { notebook: nb.info.path, folder: `${nb.info.path}/01 자료/리서치`, origin: "x", today: "2026-12-03", title: "조사", result: { kind: "md", title: "조사", blocks: [{ id: "c1", label: "¶1", text: "x" }], check: false, notes: [] } });
	const d = await loadDash(fs, await loadNotebook(fs, nb.info));
	assert.equal(d.totals.sources, 3);
	assert.equal(d.totals.done, 0);
	assert.equal(d.totals.hls, 1);
	assert.equal(d.totals.asked, 1);
	assert.equal(d.totals.mins, 124);
	assert.deepEqual(d.tracks.map((t) => t.name), ["Keynote", "Senior Leaders", "리서치"]);
	const s = d.sources.find((x) => x.sid === "SNR302")!;
	assert.equal(s.track, "Senior Leaders");
	assert.equal(s.speakers, "Dr. Matt Wood (Chief AI and Tech Officer, AWS)");
	assert.equal(s.level, "Artificial Intelligence · 300 – Advanced");
	assert.equal(s.blocks, 1);
	assert.equal(d.recent[0].q, "무슨 뜻이야?");
	assert.equal(d.recent[0].a, "인사말이에요.");
	assert.equal(d.cover, null);
});

test("thoughts are made in 02 노트 and listed; links are added, changed and removed in the hub", async () => {
	const { fs, nb, a } = await setup();
	const p = await createThought(fs, nb, "토큰 비용 vs 작업 비용", "2026-12-03", [a]);
	assert.equal(p, "13 Study/re Invent 2026/02 노트/토큰 비용 vs 작업 비용.md");
	const text = fs.files.get(p) as string;
	assert.match(text, /type: study-note/);
	assert.match(text, /- \[\[첫 세션\]\]/);
	const p2 = await createThought(fs, nb, "토큰 비용 vs 작업 비용", "2026-12-03");
	assert.notEqual(p2, p, "same title gets a free name");

	await addLink(fs, nb.info.hub, "05 Project Folders/AI 공모전 프로젝트.md", "제작비 산정");
	await addLink(fs, nb.info.hub, "2026-12-02", "");
	await addLink(fs, nb.info.hub, "AI 공모전 프로젝트", "이유를 바꿈");
	let links = parseLinks(fs.files.get(nb.info.hub) as string);
	assert.deepEqual(links, [{ target: "AI 공모전 프로젝트", reason: "이유를 바꿈" }, { target: "2026-12-02", reason: "" }]);
	await removeLink(fs, nb.info.hub, "AI 공모전 프로젝트");
	links = parseLinks(fs.files.get(nb.info.hub) as string);
	assert.deepEqual(links, [{ target: "2026-12-02", reason: "" }]);

	fs.files.set(nb.info.hub, (fs.files.get(nb.info.hub) as string).replace("engine_style: 기본", "engine_style: 기본\ncover: 99 작업실/대시보드 배경.jpg"));
	fs.files.set("13 Study/re Invent 2026/99 작업실/대시보드 배경.jpg", new ArrayBuffer(4));
	const d = await loadDash(fs, await loadNotebook(fs, nb.info));
	assert.equal(d.cover, "13 Study/re Invent 2026/99 작업실/대시보드 배경.jpg");
	assert.equal(d.thoughts.length, 2);
	assert.equal(d.links.length, 1);
	assert.equal(d.thoughts[0].excerpt, "내 생각", "the guide line is not the excerpt");
});
