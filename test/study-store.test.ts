import { test } from "node:test";
import assert from "node:assert/strict";
import {
	answerHighlight,
	askOnHighlight,
	createFolder,
	createNotebook,
	dropHighlight,
	importSource,
	listNotebooks,
	loadNotebook,
	markHighlight,
	moveSource,
	readSource,
	renameSource,
	saveMap,
	archiveMap,
	writeSummary,
	type FsEntry,
	type StudyFs,
} from "../src/study/store.ts";
import { orderedHighlights, parseMap, setFmField, splitFrontmatter } from "../src/study/model.ts";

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

const ROOT = "13 Study";
const TODAY = "2026-12-03";

test("create a notebook, list it, import sources into folders", async () => {
	const fs = fakeFs();
	const nb = await createNotebook(fs, ROOT, "re:Invent 2026", "🎓", TODAY);
	assert.equal(nb.path, "13 Study/re Invent 2026", "a colon is not allowed in a folder name");
	assert.ok(fs.exists("13 Study/re Invent 2026/01 자료"));
	assert.ok(fs.exists("13 Study/re Invent 2026/00 지식 체계도.md"));
	assert.equal((await listNotebooks(fs, ROOT))[0].title, "re:Invent 2026", "the title keeps what the user typed");
	assert.equal((await listNotebooks(fs, ROOT)).length, 1);
	// A second notebook with the same title does not overwrite the first.
	const nb2 = await createNotebook(fs, ROOT, "re:Invent 2026", "🎓", TODAY);
	assert.equal(nb2.path, "13 Study/re Invent 2026 2");
	assert.equal((await listNotebooks(fs, ROOT)).length, 2);

	const folder = await createFolder(fs, `${nb.path}/01 자료`, "키노트");
	await assert.rejects(createFolder(fs, `${nb.path}/01 자료`, "키노트"), /같은 이름/);
	const a = await importSource(fs, { notebook: nb.path, folder, origin: "개막 연설.vtt", original: new ArrayBuffer(8), today: TODAY, result: { kind: "video", title: "개막 연설", check: false, notes: [], blocks: [{ id: "t-5", label: "00:05", text: "Welcome." }] } });
	const b = await importSource(fs, { notebook: nb.path, folder, origin: "개막 연설.vtt", today: TODAY, result: { kind: "video", title: "개막 연설", check: false, notes: [], blocks: [{ id: "t-9", label: "00:09", text: "Again." }] } });
	assert.equal(a.id, "S-0001");
	assert.equal(b.id, "S-0002");
	assert.notEqual(a.path, b.path, "same title → the second gets a number");
	assert.match(b.path, /개막 연설 2\.md$/);
	assert.ok(fs.exists(`${nb.path}/99 작업실/원본/S-0001 개막 연설.vtt`), "the original is kept");
	const { note } = await readSource(fs, a.path);
	assert.equal(note.fm.origin, "99 작업실/원본/S-0001 개막 연설.vtt");
	assert.equal(note.fm.status, "정리 전");

	const info = (await listNotebooks(fs, ROOT)).find((n) => n.path === nb.path)!;
	assert.equal(info.sources, 2);
	assert.equal(info.done, 0);
	const data = await loadNotebook(fs, info);
	assert.deepEqual(data.tree.children.map((c) => c.name), ["키노트"]);
	assert.equal(data.mapExists, true);
});

test("a scanned file asks to be checked", async () => {
	const fs = fakeFs();
	const nb = await createNotebook(fs, ROOT, "스캔", "📄", TODAY);
	const r = await importSource(fs, { notebook: nb.path, folder: `${nb.path}/01 자료`, origin: "scan.pdf", today: TODAY, result: { kind: "pdf", title: "scan", check: true, notes: [], blocks: [] } });
	assert.equal((await readSource(fs, r.path)).note.fm.status, "변환 확인 필요");
});

test("highlights through the store: mark, ask, answer, order, drop", async () => {
	const fs = fakeFs();
	const nb = await createNotebook(fs, ROOT, "공부", "📚", TODAY);
	const r = await importSource(fs, {
		notebook: nb.path,
		folder: `${nb.path}/01 자료`,
		origin: "x.txt",
		today: TODAY,
		result: { kind: "text", title: "글", check: false, notes: [], blocks: [{ id: "c1", label: "¶1", text: "첫째 문단입니다" }, { id: "c2", label: "¶2", text: "둘째 문단입니다" }] },
	});
	await writeSummary(fs, r.path, "> 요약\n\n### 1. 절 ^g1\n- 정리된 한 줄 [[#^c2|¶2]] ^i1");
	assert.equal((await readSource(fs, r.path)).note.fm.status, "정리됨");

	const h2 = await markHighlight(fs, r.path, "c2", 0, 3, TODAY);
	const h1 = await markHighlight(fs, r.path, "i1", 0, 2, TODAY);
	assert.deepEqual([h2, h1], ["h1", "h2"]);
	await askOnHighlight(fs, r.path, h1, "이게 뭐야?");
	await answerHighlight(fs, r.path, h1, "설명 [[#^c2|¶2]]");
	const { text, note } = await readSource(fs, r.path);
	assert.deepEqual(note.highlights.find((h) => h.id === h1)!.thread, [{ q: "이게 뭐야?", a: "설명 [[#^c2|¶2]]" }]);
	// numbering follows the place in the note: 정리본 line first
	assert.deepEqual(orderedHighlights(text, note).map((h) => [h.n, h.id, h.anchor, h.lost]), [[1, "h2", "i1", false], [2, "h1", "c2", false]]);
	await dropHighlight(fs, r.path, h2);
	assert.deepEqual((await readSource(fs, r.path)).note.highlights.map((h) => h.id), ["h2"]);
	await assert.rejects(markHighlight(fs, r.path, "i1", 1, 3, TODAY), /겹치/);
	await assert.rejects(markHighlight(fs, r.path, "nope", 0, 1, TODAY), /찾지 못/);
});

test("move and rename keep the note", async () => {
	const fs = fakeFs();
	const nb = await createNotebook(fs, ROOT, "정리", "🗂", TODAY);
	const base = `${nb.path}/01 자료`;
	const r = await importSource(fs, { notebook: nb.path, folder: base, origin: "a.txt", today: TODAY, result: { kind: "text", title: "가", check: false, notes: [], blocks: [{ id: "c1", text: "본문" }] } });
	const f = await createFolder(fs, base, "새 폴더");
	const moved = await moveSource(fs, r.path, f);
	assert.equal(moved, `${f}/가.md`);
	const renamed = await renameSource(fs, moved, "나");
	assert.equal(renamed, `${f}/나.md`);
	assert.equal((await readSource(fs, renamed)).note.fm.id, "S-0001");
	await importSource(fs, { notebook: nb.path, folder: f, origin: "b.txt", today: TODAY, result: { kind: "text", title: "다", check: false, notes: [], blocks: [{ id: "c1", text: "본문" }] } });
	await assert.rejects(renameSource(fs, renamed, "다"), /이미 있어요/);
});

test("the map is archived before it is rewritten", async () => {
	const fs = fakeFs();
	const nb = await createNotebook(fs, ROOT, "지도", "🗺", TODAY);
	await archiveMap(fs, nb.path, TODAY);
	assert.ok(fs.exists(`${nb.path}/99 작업실/체계도 기록/지식 체계도 v1 ${TODAY}.md`));
	await saveMap(fs, nb.path, { title: "지도", version: "2", nodes: [{ title: "묶음", children: [{ title: "항목", src: "글", anchor: "i1", children: [] }] }], links: [] }, TODAY);
	const m = parseMap(await fs.read(`${nb.path}/00 지식 체계도.md`));
	assert.equal(m.version, "2");
	assert.equal(m.nodes[0].children[0].anchor, "i1");
	assert.equal(setFmField("---\na: 1\n---\n", "b", "x"), "---\na: 1\nb: x\n---\n");
});
