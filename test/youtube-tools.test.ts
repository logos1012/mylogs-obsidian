import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// 루미 youtube_* tools with the real store and model; only the Obsidian vault is simulated. 예시: 김하루.
const temp = mkdtempSync(join(tmpdir(), "mylogs-youtube-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
const stub = `export class Modal{};export class Setting{};export class PluginSettingTab{};export class App{};export class SuggestModal{};export function setTooltip(){};export class FileSystemAdapter{};export class ItemView{};export class Menu{};export function debounce(f){return f};export class Notice{};export function setIcon(){};export const Platform={isMobile:false,isDesktopApp:false};export const requestUrl=async()=>({status:0,text:""});
export const moment=()=>({format:(f)=>f==="YYYY-MM-DD"?"2026-12-02":"2026-12-02 09:00"});
export class TFile{constructor(path){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\\.md$/,'');this.extension=this.name.split('.').pop();}};
export class TFolder{constructor(path){this.path=path;this.name=path.split('/').pop();this.children=[]}};
export const normalizePath=p=>p.replace(/\\\\/g,'/').replace(/\\/+/g,'/').replace(/^\\/|\\/$/g,'');`;
const result = await build({
	stdin: { contents: `export {YOUTUBE_TOOLS} from './src/lumi/tools-youtube.ts';export {DEFAULT_SETTINGS} from './src/settings.ts';export {TFile,TFolder} from 'obsidian';`, resolveDir: resolve(import.meta.dirname, "..") },
	bundle: true,
	format: "cjs",
	platform: "node",
	write: false,
	logLevel: "silent",
	plugins: [{ name: "mock-obsidian", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" })); b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: stub, loader: "js" })); } }],
});
const bundle = join(temp, "yt.cjs");
writeFileSync(bundle, result.outputFiles[0].text);
const api = createRequire(import.meta.url)(bundle);

const TEMPLATE = `---\ntype: experiment\nid: X-YYYYMM-NN\ntitle:\nstage: 아이디어\nplan_by:\nstart:\npublish:\ndaily_min:\nthumbnail:\nupdated:\n---\n# \n\n## 던진 말\n<!-- 원문 그대로 -->\n\n## 한 문장\n\n## 가설\n\n## 방법\n\n## 잴 것\n\n## 예상 결말\n\n## 찍을 장면\n- [ ] 01 시작 선언 — 가설을 말하기 (day:: 1) (need:: 필수)\n\n## 발행\n`;

function vault() {
	const data = new Map<string, string>();
	const nodes = new Map<string, any>();
	const parentOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
	const addFolder = (path: string) => {
		if (!path) return;
		const parts = path.split("/");
		for (let n = 1; n <= parts.length; n++) {
			const p = parts.slice(0, n).join("/");
			if (!nodes.has(p)) {
				const f = new api.TFolder(p);
				nodes.set(p, f);
				nodes.get(parentOf(p))?.children.push(f);
			}
		}
	};
	const put = (path: string, text: string) => {
		addFolder(parentOf(path));
		data.set(path, text);
		if (!nodes.has(path)) {
			const f = new api.TFile(path);
			nodes.set(path, f);
			nodes.get(parentOf(path)).children.push(f);
		}
	};
	const host: any = { settings: structuredClone(api.DEFAULT_SETTINGS), app: {} };
	host.app.vault = {
		getAbstractFileByPath: (p: string) => nodes.get(p) ?? null,
		read: async (f: any) => data.get(f.path),
		cachedRead: async (f: any) => data.get(f.path),
		createFolder: async (p: string) => addFolder(p),
		create: async (p: string, t: string) => {
			if (nodes.has(p)) throw Error("exists " + p);
			put(p, t);
			return nodes.get(p);
		},
		process: async (f: any, fn: (s: string) => string) => data.set(f.path, fn(data.get(f.path)!)),
	};
	host.app.fileManager = { renameFile: async () => undefined };
	put(host.settings.youtube.expTemplate, TEMPLATE);
	return { host, data };
}
const tool = (n: string) => api.YOUTUBE_TOOLS.find((t: any) => t.name === n);

test("youtube tools: create → set publish (dates planned) → plan → shots → list", async () => {
	const v = vault();
	const ctx = { host: v.host, today: "2026-12-02" };
	const said = "아침에 30분 책을 읽으면 회의에서 말이 늘까?";
	const made = await tool("youtube_create").run(ctx, { kind: "exp", thrown: said, title: "아침 독서" });
	assert.match(made, /X-202612-01/);
	const path = `${v.host.settings.youtube.expFolder}/2026-12 아침 독서.md`;
	assert.ok(v.data.get(path)!.includes(`- 2026-12-02: "${said}"`));

	assert.match(await tool("youtube_set").run(ctx, { video: "X-202612-01", publish: "2027-01-11", overwrite_dates: false }), /시작 2026-12-07.*기획 마감 2026-11-30/);
	let text = v.data.get(path)!;
	assert.match(text, /plan_by: 2026-11-30\nstart: 2026-12-07\npublish: 2027-01-11/);
	assert.match(text, /updated: 2026-12-02/);
	// existing start is kept unless asked
	const kept = await tool("youtube_set").run(ctx, { video: "아침 독서", publish: "2027-01-13", overwrite_dates: false });
	assert.match(kept, /그대로/);
	assert.match(v.data.get(path)!, /start: 2026-12-07\npublish: 2027-01-13/);
	await assert.rejects(tool("youtube_set").run(ctx, { video: "X-202612-01", stage: "녹화" }), /단계는/);

	await tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "section", section: "가설", text: "아침 30분 독서를 한 달 하면 회의에서 먼저 말한다", mode: "fill" });
	await assert.rejects(tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "section", section: "가설", text: "다른 말", mode: "fill" }), /이미 글이 있어요/);
	assert.equal(tool("youtube_plan").big({ action: "section", mode: "replace" }), true);
	await tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "answer", n: 3, answer: "다들 바빠서 책을 놓았으니까" });
	text = v.data.get(path)!;
	assert.match(text, /## 기획 질문\n### 그래서 이게 30~40대 직장인 삶과 무슨 관계지\? \(by:: 고정\)\n\n다들 바빠서 책을 놓았으니까/);
	await assert.rejects(tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "finish" }), /기획 점검이 아직/);

	await tool("youtube_shot").run(ctx, { video: "X-202612-01", action: "add", shot: "", title: "책갈피 문장", desc: "책갈피에 적은 문장", day: "5~7" });
	assert.match(v.data.get(path)!, /- \[ \] 02 책갈피 문장 — 책갈피에 적은 문장 \(day:: 5-7\)/);
	await tool("youtube_shot").run(ctx, { video: "X-202612-01", action: "check", shot: "01" });
	assert.match(v.data.get(path)!, /- \[x\] 01 시작 선언/);
	assert.equal(tool("youtube_shot").big({ action: "delete" }), true);
	await tool("youtube_shot").run(ctx, { video: "X-202612-01", action: "delete", shot: "책갈피" });
	assert.ok(!v.data.get(path)!.includes("책갈피 문장"));

	const list = await tool("youtube_list").run(ctx, { kind: "all", month: "" });
	assert.match(list, /X-202612-01 \[실험 · 아이디어\] 아침 독서 · 발행 2027-01-13 · 시작 2026-12-07/);
	await assert.rejects(tool("youtube_storyboard").run(ctx, { video: "X-202612-01", shot: "01", all: false }), /데스크톱/);
});

test("youtube_clip: list clips, set scene · ★ on one line", async () => {
	const v = vault();
	const ctx = { host: v.host, today: "2026-12-02" };
	const path = `${v.host.settings.youtube.expFolder}/2027-01 만보 걷기.md`;
	const note = `---\ntype: experiment\nid: X-202701-01\ntitle: 만보 걷기\nstage: 진행\n---\n# 만보 걷기\n\n## 클립 메모\n### 2027-01-19\n- 07:42 IMG_0412 — 출근길 (clip:: 20270119-074210/IMG_0412) (len:: 1:42)\n  - 설명: "출근길, 장면 3번용."\n\n## 발행\n`;
	v.data.set(path, note);
	const f = new api.TFile(path);
	(v.host.app.vault.getAbstractFileByPath(v.host.settings.youtube.expFolder) ?? (await v.host.app.vault.createFolder(v.host.settings.youtube.expFolder), v.host.app.vault.getAbstractFileByPath(v.host.settings.youtube.expFolder))).children.push(f);
	const nodes = v.host.app.vault.getAbstractFileByPath;
	v.host.app.vault.getAbstractFileByPath = (p: string) => (p === path ? f : nodes(p));
	const list = await tool("youtube_clip").run(ctx, { video: "X-202701-01", clip: "" });
	assert.match(list, /20270119-074210\/IMG_0412 · 2027-01-19 07:42 · 1:42 · 설명 "출근길, 장면 3번용\."/);
	const r = await tool("youtube_clip").run(ctx, { video: "X-202701-01", clip: "IMG_0412", scene: "3", pick: true });
	assert.match(r, /장면 03 · ★ 편집에 씀/);
	assert.match(v.data.get(path)!, /\(len:: 1:42\) \(scene:: 03\) \(pick:: 1\)\n  - 설명: "출근길, 장면 3번용\."/);
	await assert.rejects(() => tool("youtube_clip").run(ctx, { video: "X-202701-01", clip: "IMG_9999", pick: true }));
});
