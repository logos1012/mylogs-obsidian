import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// 루미 youtube_* tools with the real store and model; only the Obsidian vault is simulated. 예시는 가상의 것.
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

const TEMPLATE = `---\ntype: experiment\nid: X-YYYYMM-NN\ntitle:\nstage: 아이디어\nplan_by:\nstart:\npublish:\ndaily_min:\nthumbnail:\nupdated:\n---\n# \n\n## 던진 말\n<!-- 원문 그대로 -->\n\n## 한 줄\n\n## 남는 감정\n\n## 판\n\n## 두 갈래\n\n## 꼭 찍을 것\n- [ ] 01 시작 선언 — 판을 말하기 (day:: 1)\n\n## 약속\n\n## 발행\n`;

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

	await assert.rejects(tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "section", section: "가설", text: "옛 칸", mode: "fill" }), /칸은 한 줄/);
	await tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "section", section: "판", text: "- 출근 전 30분, 종이책", mode: "fill" });
	await assert.rejects(tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "section", section: "판", text: "다른 말", mode: "fill" }), /이미 글이 있어요/);
	await tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "section", section: "남는 감정", text: "- 들어갈 때: 나도 회의에서 말 못 해\n- 나갈 때: 해 볼 만하다", mode: "fill" });
	assert.match(v.data.get(path)!, /## 남는 감정\n- 들어갈 때: 나도 회의에서 말 못 해\n- 나갈 때: 해 볼 만하다\n\n## 판\n- 출근 전 30분, 종이책/);
	assert.equal(tool("youtube_plan").big({ action: "section", mode: "replace" }), true);
	await tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "answer", n: 3, answer: "다들 바빠서 책을 놓았으니까" });
	text = v.data.get(path)!;
	assert.match(text, /## 기획 질문\n### 그래서 이게 30~40대 직장인 삶과 무슨 관계지\? \(by:: 고정\)\n\n다들 바빠서 책을 놓았으니까/);
	await assert.rejects(tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "finish" }), /아직이에요: 한 줄/);
	await tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "section", section: "한 줄", text: "- 말 못 하던 직장인이 한 달 동안 아침마다 책을 읽는다", mode: "fill" });
	await tool("youtube_plan").run(ctx, { video: "X-202612-01", action: "finish" });
	assert.match(v.data.get(path)!, /stage: 기획/);

	await tool("youtube_shot").run(ctx, { video: "X-202612-01", action: "add", shot: "", title: "책갈피 문장", desc: "책갈피에 적은 문장", day: "5~7" });
	assert.match(v.data.get(path)!, /- \[ \] 02 책갈피 문장 — 책갈피에 적은 문장 \(day:: 5-7\)/);
	await tool("youtube_shot").run(ctx, { video: "X-202612-01", action: "check", shot: "01" });
	assert.match(v.data.get(path)!, /- \[x\] 01 시작 선언/);
	assert.equal(tool("youtube_shot").big({ action: "delete" }), true);
	await tool("youtube_shot").run(ctx, { video: "X-202612-01", action: "delete", shot: "책갈피" });
	assert.ok(!v.data.get(path)!.includes("책갈피 문장"));

	const list = await tool("youtube_list").run(ctx, { kind: "all", month: "" });
	assert.match(list, /X-202612-01 \[실험 · 기획\] 아침 독서 · 발행 2027-01-13 · 시작 2026-12-07/);
	assert.equal(tool("youtube_storyboard"), undefined);
});

test("youtube_clip: list clips, set ★ · 편집 구간 · 순서 on one line", async () => {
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
	const r = await tool("youtube_clip").run(ctx, { video: "X-202701-01", clip: "IMG_0412", pick: true, part: "고비", scene: "3" });
	assert.match(r, /★ 편집에 씀 · 구간 고비 · 순서 03/);
	assert.match(v.data.get(path)!, /\(len:: 1:42\).*\(pick:: 1\).*\n  - 설명: "출근길, 장면 3번용\."/);
	assert.match(v.data.get(path)!, /\(part:: 고비\)/);
	assert.match(v.data.get(path)!, /\(scene:: 03\)/);
	assert.match(await tool("youtube_clip").run(ctx, { video: "X-202701-01", clip: "" }), /· ★ · 고비 · 순서 03/);
	await assert.rejects(() => tool("youtube_clip").run(ctx, { video: "X-202701-01", clip: "IMG_0412", part: "중간" }), /part는/);
	await assert.rejects(() => tool("youtube_clip").run(ctx, { video: "X-202701-01", clip: "IMG_9999", pick: true }));
});
