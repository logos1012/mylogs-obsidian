import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseRequestNote } from "../src/work-inbox/model.ts";
import { ONE_NOTE, ONE_PATH, ONE_DIR, WEEK_NOTE, WEEK_PATH, WEEK_DIR, REGISTRY, REG_PATH, P_NOTE, P_PATH, P_DIR, P_REG_PATH, P_REGISTRY, WI_ROOT } from "./support/work-inbox-fixtures.ts";

// 업무함 건의 「참고자료」: 진짜 쓰기 코드와 읽기 코드, 볼트와 네트워크만 흉내.
const temp = mkdtempSync(join(tmpdir(), "mylogs-wi-mat-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
const stub = `export class Modal{};export class SuggestModal{};export class Component{};export const moment=Object.assign((d)=>({format:()=>'',isoWeek:()=>1}),{});export function setIcon(){};export function setTooltip(){};export const Platform={isMobile:false,isDesktopApp:true};export const requestUrl=async()=>{throw new Error("no network in tests")};export class App{};export class PluginSettingTab{};export class Setting{};export class Notice{};export class TFile{constructor(path){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\\.[^.]+$/,'');this.extension=this.name.split('.').pop();this.stat={size:1,mtime:1}}};export class TFolder{constructor(path){this.path=path;this.name=path.split('/').pop();this.children=[]}};export const normalizePath=p=>p.replace(/\\\\/g,'/').replace(/\\/+/g,'/').replace(/^\\/|\\/$/g,'');`;
const result = await build({ stdin: { contents: `export * from './src/projects/materials-actions.ts';export {requestOwner} from './src/work-inbox/materials-owner.ts';export {projectOwner} from './src/projects/materials-owner.ts';export {readProject} from './src/pinboard/create-actions.ts';export {WorkInboxStore} from './src/work-inbox/store.ts';export {DEFAULT_SETTINGS} from './src/settings.ts';export {TFile,TFolder} from 'obsidian';`, resolveDir: resolve(import.meta.dirname, "..") }, bundle: true, format: "cjs", platform: "node", write: false, plugins: [{ name: "mock-obsidian", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" })); b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: stub, loader: "js" })); } }] });
writeFileSync(join(temp, "a.cjs"), result.outputFiles[0].text);
const api = createRequire(import.meta.url)(join(temp, "a.cjs"));

function vault() {
	const data = new Map<string, string>(), nodes = new Map<string, any>(), local = new Map<string, any>();
	const link = (c: any) => { const p = nodes.get(c.path.slice(0, c.path.lastIndexOf("/"))); if (p && !p.children.includes(c)) p.children.push(c); };
	const addFolder = (path: string) => path.split("/").forEach((_, i, a) => { const p = a.slice(0, i + 1).join("/"); if (!nodes.has(p)) { nodes.set(p, new api.TFolder(p)); link(nodes.get(p)); } });
	const put = (path: string, text: string) => { addFolder(path.slice(0, path.lastIndexOf("/"))); data.set(path, text); if (!nodes.has(path)) { nodes.set(path, new api.TFile(path)); link(nodes.get(path)); } };
	const drop = (path: string) => { data.delete(path); const n = nodes.get(path); nodes.delete(path); const p = nodes.get(path.slice(0, path.lastIndexOf("/"))); if (p) p.children = p.children.filter((c: any) => c !== n); };
	/** Rename a file, or everything in a folder. */
	const rename = (from: string, to: string) => { for (const [p, t] of [...data]) if (p === from || p.startsWith(`${from}/`)) { drop(p); put(to + p.slice(from.length), t); } };
	const app: any = {
		loadLocalStorage: (k: string) => structuredClone(local.get(k) ?? null),
		saveLocalStorage: (k: string, v: any) => void (v === null ? local.delete(k) : local.set(k, structuredClone(v))),
		vault: {
			getAbstractFileByPath: (p: string) => nodes.get(p) ?? null,
			getMarkdownFiles: () => [...nodes.values()].filter((f) => f instanceof api.TFile && f.path.endsWith(".md")),
			read: async (f: any) => data.get(f.path),
			cachedRead: async (f: any) => data.get(f.path),
			createFolder: async (p: string) => addFolder(p),
			create: async (p: string, t: string) => { if (data.has(p)) throw Error(`exists ${p}`); put(p, t); },
			process: async (f: any, fn: (s: string) => string) => void data.set(f.path, fn(data.get(f.path)!)),
			trash: async (f: any) => drop(f.path),
		},
	};
	const host: any = { app, settings: structuredClone(api.DEFAULT_SETTINGS) };
	for (const [p, t] of [[ONE_PATH, ONE_NOTE], [WEEK_PATH, WEEK_NOTE], [REG_PATH, REGISTRY], [P_PATH, P_NOTE], [P_REG_PATH, P_REGISTRY], [`${ONE_DIR}/받은 파일/양식.xlsx`, ""], [`${ONE_DIR}/관련 자료/메모.md`, "메모"]]) put(p, t);
	const sent: any[] = [];
	let n = 0;
	const deps = {
		send: async (r: any) => { sent.push(r); return { status: 200, text: "" }; },
		config: () => ({ bucket: "test-bucket", region: "ap-northeast-2", prefix: "artifacts/studio", accessKeyId: "AK", secretAccessKey: "SK" }),
		now: () => new Date(2026, 11, 24, 10, 15, 30),
		random: () => String(++n).padStart(6, "0"),
		wait: async () => {},
		open: () => {},
		desktop: () => true,
	};
	const load = () => new api.WorkInboxStore(host).load();
	const owner = async (id: string) => api.requestOwner((await load()).byId.get(id));
	const upload = (o: any, name = "a.pdf", folder = "", d = {}) => api.uploadMaterials(host, o, [new File([new Uint8Array(2048)], name)], folder, { ...deps, ...d });
	const names = async (o: any) => (await api.loadMaterials(host, o)).items.map((m: any) => m.name);
	return { host, data, local, put, drop, rename, sent, deps, load, owner, upload, names };
}
const ONE = "R-20261201-1", PERSONAL = "R-20261201-2", WEEK = "R-20261103-1";

test("회사 · 개인 · 매주 건: 건 폴더의 참고자료.md에 적고, S3는 private/projects/inbox/{건 id}/ 안에만", async () => {
	for (const [id, dir] of [[ONE, ONE_DIR], [PERSONAL, P_DIR], [WEEK, WEEK_DIR]]) {
		const v = vault();
		const o = await v.owner(id);
		const before = new Map(v.data);
		assert.equal(await v.upload(o), 1);
		assert.equal(new URL(v.sent[0].url).pathname, `/private/projects/inbox/${id}/20261224-101530-000001-a.pdf`);
		const note = v.data.get(`${dir}/참고자료.md`)!;
		assert.match(note, new RegExp(`^---\\ntype: request-materials\\nrequest: ${id}\\n`));
		assert.doesNotMatch(note, /X-Amz|https:/);
		await api.createFolder(v.host, o, "계약", v.deps);
		const [m] = (await api.loadMaterials(v.host, o)).items;
		await api.moveToFolder(v.host, o, m, "계약", false, v.deps);
		assert.equal((await api.loadMaterials(v.host, o)).items[0].folder, "계약");
		// 건 노트, 등록부, 받은 파일, 관련 자료는 그대로다.
		for (const [p, t] of before) assert.equal(v.data.get(p), t, p);
		assert.equal(v.data.size, before.size + 1);
	}
});

test("참고자료 노트는 업무 건으로 읽히지 않고 파일 목록에도 섞이지 않는다", async () => {
	const v = vault();
	const was = await v.load();
	// 노트 하나뿐인 건: 연도 폴더에 바로 있다.
	const lone = `${WI_ROOT}/2026/혼자 있는 건.md`;
	v.put(lone, ONE_NOTE.replaceAll(ONE, "R-20261202-1"));
	for (const id of [ONE, PERSONAL, WEEK, "R-20261202-1"]) assert.equal(await v.upload(await v.owner(id), "type: work-request.pdf"), 1);
	const now = await v.load();
	assert.deepEqual(now.requests.map((r: any) => r.id).sort(), [...was.requests.map((r: any) => r.id), "R-20261202-1"].sort());
	assert.deepEqual(now.issues, []);
	for (const id of [ONE, PERSONAL, WEEK]) assert.deepEqual(now.files.get(id), was.files.get(id));
	assert.deepEqual(now.files.get(ONE).received.map((f: any) => f.name), ["양식.xlsx"]);
	assert.deepEqual(now.files.get(ONE).refs.map((f: any) => f.name), ["메모.md"]);
	const notes = [...v.data].filter(([p]) => /참고자료[^/]*\.md$/.test(p));
	assert.equal(notes.length, 4);
	for (const [p, t] of notes) assert.equal(parseRequestNote(p, t), null);
});

test("폴더 없는 건: id가 든 이름으로 옆에 두고, 다른 건과 섞이지 않으며, 이름을 바꾸거나 폴더를 만들어 옮겨도 찾는다", async () => {
	const v = vault();
	const dir = `${WI_ROOT}/2026`;
	v.put(`${dir}/하나.md`, ONE_NOTE.replaceAll(ONE, "R-20261202-1"));
	v.put(`${dir}/둘.md`, ONE_NOTE.replaceAll(ONE, "R-20261202-2"));
	await v.upload(await v.owner("R-20261202-1"), "a.pdf");
	await v.upload(await v.owner("R-20261202-2"), "b.pdf");
	assert.ok(v.data.has(`${dir}/참고자료 R-20261202-1.md`) && v.data.has(`${dir}/참고자료 R-20261202-2.md`));
	assert.ok(!v.data.has(`${dir}/참고자료.md`));
	v.rename(`${dir}/하나.md`, `${dir}/2026-12-02 하나/하나.md`);
	const o = await v.owner("R-20261202-1");
	assert.deepEqual(await v.names(o), ["a.pdf"]);
	await v.upload(o, "c.pdf");
	assert.deepEqual(await v.names(o), ["c.pdf", "a.pdf"]);
	assert.ok(!v.data.has(`${dir}/2026-12-02 하나/참고자료.md`));
	assert.deepEqual(await v.names(await v.owner("R-20261202-2")), ["b.pdf"]);
});

test("올리는 도중 건 폴더 이름이 바뀌거나 프로젝트로 옮겨지면 id로 다시 찾아 적는다", async () => {
	for (const to of [`${WI_ROOT}/2026/2026-12-01 새 제목`, "05 Project Folders/회사/뉴스레터 창간/99 작업실/10 자료/2026-12-01 옮긴 건"]) {
		const v = vault();
		const o = await v.owner(ONE);
		await v.upload(o, "first.pdf");
		assert.equal(await v.upload(o, "second.pdf", "", { send: async () => { v.rename(ONE_DIR, to); return { status: 200, text: "" }; } }), 1);
		assert.ok(!v.data.has(`${ONE_DIR}/참고자료.md`));
		assert.match(v.data.get(`${to}/참고자료.md`)!, /first\.pdf[^]*second\.pdf/);
		assert.deepEqual(await v.names(o), ["second.pdf", "first.pdf"]);
	}
	// 건이 없어지면 올리지 않는다. 보관된 프로젝트로 옮긴 건도.
	const v = vault();
	const o = await v.owner(ONE);
	v.rename(ONE_DIR, "10 Archive Box/Projects/회사/끝난 것/2026-12-01 옮긴 건");
	assert.equal(await v.upload(o), 0);
	assert.match(api.materialsState(v.host, o.key).problems[0].why, /보관된 건/);
	const w = vault();
	const gone = await w.owner(ONE);
	w.drop(ONE_PATH);
	assert.equal(await w.upload(gone), 0);
	assert.match(api.materialsState(w.host, gone.key).problems[0].why, /찾지 못했어요/);
	assert.equal(v.sent.length + w.sent.length, 0);
});

test("같은 자리에 다른 노트가 있을 때: 건 노트나 다른 건 · 프로젝트의 참고자료에 적지 않는다", async () => {
	const v = vault();
	// 제목이 「참고자료」인 건: 건 노트가 바로 그 이름이다.
	const dir = `${WI_ROOT}/2026/2026-12-02 참고자료`;
	const text = ONE_NOTE.replaceAll(ONE, "R-20261202-1");
	v.put(`${dir}/참고자료.md`, text);
	await v.upload(await v.owner("R-20261202-1"));
	assert.equal(v.data.get(`${dir}/참고자료.md`), text);
	assert.ok(v.data.has(`${dir}/참고자료 R-20261202-1.md`));
	// 한 폴더에 건 노트가 둘.
	v.put(`${ONE_DIR}/덧붙은 건.md`, ONE_NOTE.replaceAll(ONE, "R-20261202-2"));
	await v.upload(await v.owner(ONE), "one.pdf");
	await v.upload(await v.owner("R-20261202-2"), "two.pdf");
	assert.deepEqual([await v.names(await v.owner(ONE)), await v.names(await v.owner("R-20261202-2"))], [["one.pdf"], ["two.pdf"]]);
	// 사람이 먼저 만들어 둔 참고자료.md에는 이어 적는다.
	v.put(`${P_DIR}/참고자료.md`, "내가 쓴 글\n");
	await v.upload(await v.owner(PERSONAL));
	assert.match(v.data.get(`${P_DIR}/참고자료.md`)!, /^내가 쓴 글\n\n- 2026-12-24 \[a\.pdf\]/);
	// 노트만 프로젝트의 자료 폴더로 옮긴 건은 프로젝트의 참고자료에 섞이지 않는다.
	const work = "05 Project Folders/회사/뉴스레터 창간/99 작업실/10 자료";
	v.put(`${work}/참고자료.md`, "---\ntype: project-materials\nproject: P-newsletter\n---\n");
	const o = await v.owner(WEEK);
	v.rename(WEEK_PATH, `${work}/출석표.md`);
	await v.upload(o);
	assert.equal(v.data.get(`${work}/참고자료.md`), "---\ntype: project-materials\nproject: P-newsletter\n---\n");
	assert.ok(v.data.has(`${work}/참고자료 ${WEEK}.md`));
});

test("끝난 건도 다른 파일 칸처럼 넣고 열 수 있다. id 없는 건은 올리지 않는다", async () => {
	const v = vault();
	v.put(ONE_PATH, ONE_NOTE.replace("status: 접수", "status: 끝"));
	const o = await v.owner(ONE);
	assert.equal(o.readOnly, false);
	assert.equal(await v.upload(o), 1);
	await api.openMaterial(v.host, (await api.loadMaterials(v.host, o)).items[0], v.deps);
	v.put(PERSONAL_BAD, P_NOTE.replace(/^id: .*$/m, "id:"));
	const sent = v.sent.length;
	const bad = await v.owner("");
	assert.equal(await v.upload(bad), 0);
	assert.match(api.materialsState(v.host, bad.key).problems[0].why, /건에 id가 없어요/);
	assert.equal(v.sent.length, sent);
});
const PERSONAL_BAD = `${P_DIR} 2/신청서.md`;

test("프로젝트와 건의 기다리는 자료는 섞이지 않는다", async () => {
	const v = vault();
	const o = await v.owner(ONE);
	v.host.app.saveLocalStorage("mylogs-project-materials-pending", { [ONE]: [{ name: "남의 것" }] });
	assert.equal(api.materialsState(v.host, o.key).pending.length, 0);
	assert.equal(o.key, `request:${ONE}`);
});
