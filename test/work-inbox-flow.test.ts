import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { newMonthSkeleton } from "../src/desk/model.ts";
import { parseRegistry, parseRequestNote } from "../src/work-inbox/model.ts";
import { ONE_NOTE, ONE_PATH, ONE_DIR, WEEK_NOTE, WEEK_PATH, WEEK_DIR, REGISTRY, REG_PATH, deskDec, P_NOTE, P_PATH, P_DIR, P_REG_PATH, P_REGISTRY, P_LINE } from "./support/work-inbox-fixtures.ts";

// Real actions and parsers; only the Obsidian storage adapter is simulated (as in plan-actions.test.ts).
const temp = mkdtempSync(join(tmpdir(), "mylogs-wi-test-")); after(() => rmSync(temp, { recursive: true, force: true }));
const stub = `export class Modal{};export class SuggestModal{};export class Component{};export const moment=Object.assign((d)=>({format:()=>'',isoWeek:()=>1}),{});export function setIcon(){};export function setTooltip(){};export const Platform={isMobile:false};export const requestUrl=async()=>({status:0,text:""});export class App{};export class PluginSettingTab{};export class Setting{};export class Notice{constructor(message){globalThis.__notices?.push(message)}};export class TFile{constructor(path,size){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\\.[^.]+$/,'');this.extension=(this.name.split('.').pop()||'');this.stat={size:size||0,mtime:1764547200000}}};export class TFolder{constructor(path){this.path=path;this.name=path.split('/').pop();this.children=[]}};export const normalizePath=p=>p.replace(/\\\\/g,'/').replace(/\\/+/g,'/').replace(/^\\/|\\/$/g,'');`;
const result = await build({ stdin: { contents: `export * from './src/work-inbox/actions.ts';export {WorkInboxStore} from './src/work-inbox/store.ts';export {DEFAULT_SETTINGS} from './src/settings.ts';export {WORK_TOOLS} from './src/lumi/tools-work.ts';export {TFile,TFolder} from 'obsidian';`, resolveDir: resolve(import.meta.dirname, "..") }, bundle: true, format: "cjs", platform: "node", write: false, plugins: [{ name: "mock-obsidian", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" })); b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: stub, loader: "js" })); } }] });
const bundle = join(temp, "wi.cjs"); writeFileSync(bundle, result.outputFiles[0].text); const api = createRequire(import.meta.url)(bundle);

const DESK = "03 Desk Calendar/2026/2026-12.md";
const DESK_INDEX = "03 Desk Calendar/Desk Calendar Index.md";

function vault() {
	const data = new Map<string, string>(), bins = new Map<string, ArrayBuffer>(), nodes = new Map<string, any>();
	const link = (child: any) => { const parent = child.path.slice(0, child.path.lastIndexOf("/")); const p = nodes.get(parent); if (p && !p.children.includes(child)) p.children.push(child); };
	const addFolder = (path: string) => { if (!path) return; const parts = path.split("/"); for (let n = 1; n <= parts.length; n++) { const p = parts.slice(0, n).join("/"); if (!nodes.has(p)) { const f = new api.TFolder(p); nodes.set(p, f); link(f); } } };
	const put = (path: string, text: string) => { addFolder(path.slice(0, path.lastIndexOf("/"))); data.set(path, text); if (!nodes.has(path)) { const f = new api.TFile(path, text.length); nodes.set(path, f); link(f); } };
	const putBin = (path: string, size: number) => { addFolder(path.slice(0, path.lastIndexOf("/"))); bins.set(path, new ArrayBuffer(size)); const f = new api.TFile(path, size); nodes.set(path, f); link(f); };
	const host: any = { settings: { ...api.DEFAULT_SETTINGS }, app: {} };
	host.app.vault = {
		getAbstractFileByPath: (p: string) => nodes.get(p) ?? null,
		getMarkdownFiles: () => [...nodes.values()].filter((f) => f instanceof api.TFile && f.path.endsWith(".md")),
		read: async (f: any) => { if (!data.has(f.path)) throw Error("missing " + f.path); return data.get(f.path); },
		cachedRead: async (f: any) => data.get(f.path),
		createFolder: async (p: string) => addFolder(p),
		create: async (p: string, t: string) => { if (nodes.has(p)) throw Error("exists " + p); put(p, t); return nodes.get(p); },
		createBinary: async (p: string, b: ArrayBuffer) => { if (nodes.has(p)) throw Error("exists " + p); putBin(p, b.byteLength); return nodes.get(p); },
		process: async (f: any, fn: (s: string) => string) => { if (!data.has(f.path)) throw Error("missing"); data.set(f.path, fn(data.get(f.path)!)); return data.get(f.path); },
		trash: async () => {},
	};
	put(ONE_PATH, ONE_NOTE);
	putBin(`${ONE_DIR}/받은 파일/(양식) 동아리 예산 조사_(팀명).xlsx`, 2048);
	putBin(`${ONE_DIR}/받은 파일/(참고) 3분기 취합본.xlsx`, 4096);
	put(WEEK_PATH, WEEK_NOTE);
	putBin(`${WEEK_DIR}/받은 파일/2026-11-24/출석표 양식.xlsx`, 1000);
	putBin(`${WEEK_DIR}/받은 파일/2026-11-17/출석표 양식.xlsx`, 1000);
	put(REG_PATH, REGISTRY);
	put(DESK, deskDec(newMonthSkeleton(2026, 12, "2026-12-01")).replace(/(### 2026-12-05\r?\n)/, `$1${P_LINE}\n`));
	put(P_PATH, P_NOTE);
	putBin(`${P_DIR}/받은 파일/방과후 신청서.hwpx`, 3000);
	put(P_REG_PATH, P_REGISTRY);
	put(DESK_INDEX, "---\nupdated: 2026-12-01\n---\n\n## 변경 기록\n");
	return { host, data, bins, put, putBin };
}

test("읽기: 노트 2건, 받은 파일, 매주 날짜 폴더, 12월 Desk 줄", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const snap = await store.load();
	assert.deepEqual(snap.requests.map((r: any) => r.id).sort(), ["R-20261103-1", "R-20261201-1", "R-20261201-2"]);
	assert.equal(snap.byId.get("R-20261201-1").side, "회사");
	assert.equal(snap.byId.get("R-20261201-2").side, "개인");
	assert.deepEqual(snap.roots.map((x: any) => x.registryPath), [REG_PATH, P_REG_PATH]);
	assert.deepEqual(snap.files.get("R-20261201-1").received.map((f: any) => f.name), ["(양식) 동아리 예산 조사_(팀명).xlsx", "(참고) 3분기 취합본.xlsx"]);
	assert.equal(snap.files.get("R-20261201-1").received[0].size, 2048);
	assert.deepEqual(snap.files.get("R-20261103-1").received.map((f: any) => f.group), ["2026-11-24", "2026-11-17"]);
	const refs = await store.refsOf("R-20261201-1");
	assert.equal(refs.length, 1);
	assert.equal(refs[0].where, "Desk 12/04");
	assert.equal(refs[0].status, "scheduled");
	// The registry itself is not a 건.
	assert.ok(!snap.requests.some((r: any) => r.path === REG_PATH));
	assert.ok(!snap.requests.some((r: any) => r.path === P_REG_PATH));
});

test("상태: 작성 중 → 제출(달력 완료 거절) → 끝(등록부 섹션 이동), 다른 줄·본문 그대로", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const deskBefore = v.data.get(DESK)!;
	let r = await api.changeRequestStatus(v.host, store, "R-20261201-1", "작성 중");
	assert.ok(r.ok, r.message);
	let note = v.data.get(ONE_PATH)!;
	assert.match(note, /^status: 작성 중$/m);
	assert.match(note, /^updated: \d{4}-\d{2}-\d{2}$/m);
	assert.equal(note.replace(/^status: .*$/m, "").replace(/^updated: .*$/m, ""), ONE_NOTE.replace(/^status: .*$/m, "").replace(/^updated: .*$/m, ""));
	assert.equal(parseRegistry(v.data.get(REG_PATH)!).rows.find((x) => x.cells[0] === "R-20261201-1")!.get("상태"), "작성 중");
	// 제출, 「달력 할 일도 완료로?」 → 상태만 (keep): 달력 줄은 그대로.
	r = await api.changeRequestStatus(v.host, store, "R-20261201-1", "제출", { calendar: "keep" });
	assert.ok(r.ok && r.calendar === 0);
	assert.equal(v.data.get(DESK), deskBefore);
	// 끝: 「진행 중」 → 「끝남」.
	r = await api.changeRequestStatus(v.host, store, "R-20261201-1", "끝");
	assert.ok(r.ok);
	const reg = parseRegistry(v.data.get(REG_PATH)!);
	assert.equal(reg.rows.find((x) => x.cells[0] === "R-20261201-1")!.table, "끝남");
	assert.equal(reg.rows.filter((x) => x.table === "진행 중").length, 0);
	assert.match(v.data.get(REG_PATH)!, /## 변경 기록\n- \d{4}-\d{2}-\d{2}: R-20261201-1 「독서 동아리 예산 조사」 상태 제출 → 끝 \(플러그인\)/);
	// The 매주 row and 기본 정보 stay as they were.
	assert.ok(v.data.get(REG_PATH)!.includes("| R-20261103-1 | 주간 독서 모임 출석표 |"));
	assert.equal(v.data.get(DESK), deskBefore);
});

test("상태: 제출 + 달력 완료 수락 → Desk 원본 줄만 [x], Desk 변경 기록", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const r = await api.changeRequestStatus(v.host, store, "R-20261201-1", "제출", { calendar: "done" });
	assert.ok(r.ok, r.message);
	assert.equal(r.calendar, 1);
	const desk = v.data.get(DESK)!;
	assert.match(desk, /- \[x\] 동아리 예산 조사 제출 — 총무팀 박서연, 예산 xlsx \(request:: R-20261201-1\) #회사/);
	assert.match(desk, /- \[ \] 14:00 독서 모임 준비/);
	assert.match(v.data.get(DESK_INDEX)!, /동아리 예산 조사 제출/);
	assert.equal(openCount(await new api.WorkInboxStore(v.host).refsOf("R-20261201-1")), 0);
});

test("상태: 취소 + 놓아줌 → - [-] … (why:: …); 이유 없으면 바꾸지 않음", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const bad = await api.changeRequestStatus(v.host, store, "R-20261201-1", "취소", { calendar: "cancel" });
	assert.ok(!bad.ok);
	assert.match(v.data.get(ONE_PATH)!, /^status: 접수$/m);
	const r = await api.changeRequestStatus(v.host, store, "R-20261201-1", "취소", { calendar: "cancel", why: "요청이 철회됨" });
	assert.ok(r.ok, r.message);
	assert.match(v.data.get(DESK)!, /- \[-\] 동아리 예산 조사 제출 — 총무팀 박서연, 예산 xlsx \(why:: 요청이 철회됨\) \(request:: R-20261201-1\) #회사/);
	assert.equal(parseRegistry(v.data.get(REG_PATH)!).rows.find((x) => x.cells[0] === "R-20261201-1")!.table, "끝남");
});

test("충돌: 읽은 뒤 노트가 바뀌면 덮어쓰지 않는다", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const snap = await store.load();
	const read = snap.texts.get(ONE_PATH);
	// Someone (Hermes, another device) edits the note after the screen read it.
	v.data.set(ONE_PATH, ONE_NOTE.replace("- 팀명은 「독서지원팀」.", "- 팀명은 「독서지원팀」. 다른 기기에서 고침"));
	const regBefore = v.data.get(REG_PATH);
	const r = await api.changeRequestStatus(v.host, store, "R-20261201-1", "작성 중", { expectedText: read });
	assert.ok(!r.ok);
	assert.match(r.message, /바뀌었어요/);
	assert.match(v.data.get(ONE_PATH)!, /다른 기기에서 고침/);
	assert.match(v.data.get(ONE_PATH)!, /^status: 접수$/m);
	assert.equal(v.data.get(REG_PATH), regBefore);
});

test("상태: 쓸 수 없는 상태, 매주 노트는 진행 | 끝", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	assert.ok(!(await api.changeRequestStatus(v.host, store, "R-20261103-1", "제출")).ok);
	const r = await api.changeRequestStatus(v.host, store, "R-20261103-1", "끝");
	assert.ok(r.ok, r.message);
	assert.equal(parseRegistry(v.data.get(REG_PATH)!).rows.find((x) => x.cells[0] === "R-20261103-1")!.table, "매주");
	assert.equal(parseRequestNote(WEEK_PATH, v.data.get(WEEK_PATH)!)!.status, "끝");
});

test("파일 더하기: 제출본 폴더를 만들고, 같은 이름은 묻고(건너뛰기 · 새 이름) 덮어쓰지 않는다", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const r = (await store.load()).byId.get("R-20261201-1");
	let added = await api.addRequestFiles(v.host, store, r, "submitted", [{ name: "동아리 예산 조사_독서지원팀.xlsx", data: new ArrayBuffer(10) }], async () => "skip");
	assert.deepEqual(added, ["동아리 예산 조사_독서지원팀.xlsx"]);
	assert.ok(v.bins.has(`${ONE_DIR}/제출본/동아리 예산 조사_독서지원팀.xlsx`));
	const asked: string[] = [];
	added = await api.addRequestFiles(v.host, store, r, "submitted", [{ name: "동아리 예산 조사_독서지원팀.xlsx", data: new ArrayBuffer(20) }], async (n: string) => { asked.push(n); return "skip"; });
	assert.deepEqual(added, []);
	assert.deepEqual(asked, ["동아리 예산 조사_독서지원팀.xlsx"]);
	assert.equal(v.bins.get(`${ONE_DIR}/제출본/동아리 예산 조사_독서지원팀.xlsx`)!.byteLength, 10);
	added = await api.addRequestFiles(v.host, store, r, "submitted", [{ name: "동아리 예산 조사_독서지원팀.xlsx", data: new ArrayBuffer(20) }], async () => "rename");
	assert.deepEqual(added, ["동아리 예산 조사_독서지원팀 (2).xlsx"]);
	assert.match(v.data.get(REG_PATH)!, /R-20261201-1 제출본 추가: 동아리 예산 조사_독서지원팀 \(2\)\.xlsx \(플러그인\)/);
	const files = (await store.load()).files.get("R-20261201-1");
	assert.equal(files.submitted.length, 2);
	assert.equal(files.received.length, 2);
});

test("파일 더하기: 관련 자료는 따로 모이고, 하위 폴더 경로가 보이며, 받은 파일 수에 섞이지 않는다", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const r = (await store.load()).byId.get("R-20261201-1");
	const added = await api.addRequestFiles(v.host, store, r, "refs", [{ name: "작년 결산_독서지원팀.xlsx", data: new ArrayBuffer(8) }], async () => "skip");
	assert.deepEqual(added, ["작년 결산_독서지원팀.xlsx"]);
	assert.ok(v.bins.has(`${ONE_DIR}/관련 자료/작년 결산_독서지원팀.xlsx`));
	assert.match(v.data.get(REG_PATH)!, /R-20261201-1 관련 자료 추가: 작년 결산_독서지원팀\.xlsx/);
	await api.addRequestFiles(v.host, store, r, "refs", [{ name: "회의 메모.txt", data: new ArrayBuffer(3) }], async () => "skip", "예산");
	const files = (await store.load()).files.get("R-20261201-1");
	assert.deepEqual(files.refs.map((f: any) => f.rel), ["예산/회의 메모.txt", "작년 결산_독서지원팀.xlsx"]);
	assert.equal(files.received.length, 2);
	assert.equal(files.submitted.length, 0);
});

test("이전 버전: 건 폴더의 이전 버전/과 옛 제출본/이전 버전/은 제출본에 안 섞이고 이전 버전으로 모인다", async () => {
	const v = vault();
	v.putBin(`${ONE_DIR}/제출본/최종_독서지원팀.hwpx`, 30);
	v.putBin(`${ONE_DIR}/이전 버전/최종_독서지원팀_v1 (12-07 11시41분 메모).hwpx`, 20);
	v.putBin(`${ONE_DIR}/제출본/이전 버전/최종_독서지원팀_v2 (12-07 13시24분 메모).hwpx`, 25);
	const files = (await new api.WorkInboxStore(v.host).load()).files.get("R-20261201-1");
	assert.deepEqual(files.submitted.map((f: any) => f.name), ["최종_독서지원팀.hwpx"]);
	assert.deepEqual(files.old.map((f: any) => f.name).sort(), ["최종_독서지원팀_v1 (12-07 11시41분 메모).hwpx", "최종_독서지원팀_v2 (12-07 13시24분 메모).hwpx"]);
	assert.equal(files.received.length, 2);
});

test("루미 work_request_list · status 미리보기", async () => {
	const v = vault();
	const ctx: any = { host: v.host, today: "2026-12-01" };
	const list = api.WORK_TOOLS.find((t: any) => t.name === "work_request_list");
	const out = await list.run(ctx, { which: "active" });
	assert.match(out, /R-20261201-1 · 회사 · 독서 동아리 예산 조사 · 박서연 \(총무팀\) · 접수 2026-12-01 · 마감 2026-12-04 \(D-3\) · 상태 접수 · series 동아리 예산 조사 · 받은 파일 2 · 남은 달력 할 일 1/);
	const st = api.WORK_TOOLS.find((t: any) => t.name === "work_request_status");
	assert.equal(st.big({ status: "끝" }), true);
	assert.equal(st.big({ status: "작성 중" }), false);
	const pv = await st.preview(ctx, { request: "독서 동아리 예산 조사", status: "제출", calendar: "done" });
	assert.deepEqual(pv.lines, ["접수 → 제출", "달력 할 일 1개를 완료로", "등록부 상태 칸을 바꿔요."]);
});

function openCount(refs: any[]): number {
	return refs.filter((r) => r.checkbox !== null && r.status === "scheduled").length;
}

test("개인 업무함: 상태 · 파일은 개인 등록부만 고치고, 달력 줄(#회사 없음)도 같은 길로", async () => {
	const v = vault();
	const store = new api.WorkInboxStore(v.host);
	const companyReg = v.data.get(REG_PATH);
	const refs = await store.refsOf("R-20261201-2");
	assert.equal(refs.length, 1);
	assert.equal(refs[0].where, "Desk 12/05");
	const r = await api.changeRequestStatus(v.host, store, "R-20261201-2", "제출", { calendar: "done" });
	assert.ok(r.ok, r.message);
	assert.match(r.message, /「제출」로 바꿨어요/);
	assert.match(v.data.get(P_PATH)!, /^status: 제출$/m);
	assert.equal(parseRegistry(v.data.get(P_REG_PATH)!).rows.find((x) => x.cells[0] === "R-20261201-2")!.get("상태"), "제출");
	assert.match(v.data.get(P_REG_PATH)!, /- \d{4}-\d{2}-\d{2}: R-20261201-2 「방과후 수업 신청서」 상태 접수 → 제출 \(플러그인\)/);
	assert.equal(v.data.get(REG_PATH), companyReg, "회사 등록부는 그대로");
	assert.match(v.data.get(DESK)!, /- \[x\] 방과후 수업 신청서 제출 — 해오름초등학교, 한글 양식 \(request:: R-20261201-2\)\n/);
	const done = await api.changeRequestStatus(v.host, store, "R-20261201-2", "끝");
	assert.ok(done.ok);
	assert.equal(parseRegistry(v.data.get(P_REG_PATH)!).rows.find((x) => x.cells[0] === "R-20261201-2")!.table, "끝남");
	const req = (await store.load()).byId.get("R-20261201-2");
	const added = await api.addRequestFiles(v.host, store, req, "submitted", [{ name: "방과후 신청서_김하루.hwpx", data: new ArrayBuffer(5) }], async () => "skip");
	assert.deepEqual(added, ["방과후 신청서_김하루.hwpx"]);
	assert.ok(v.bins.has(`${P_DIR}/제출본/방과후 신청서_김하루.hwpx`));
	assert.match(v.data.get(P_REG_PATH)!, /R-20261201-2 제출본 추가: 방과후 신청서_김하루\.hwpx/);
	assert.equal(v.data.get(REG_PATH), companyReg);
});

test("루미 work_request_list: side로 회사 / 개인 나눠 보기", async () => {
	const v = vault();
	const ctx: any = { host: v.host, today: "2026-12-01" };
	const list = api.WORK_TOOLS.find((t: any) => t.name === "work_request_list");
	const personal = await list.run(ctx, { which: "active", side: "개인" });
	assert.match(personal, /R-20261201-2 · 개인 · 방과후 수업 신청서 · 해오름초등학교/);
	assert.doesNotMatch(personal, /R-20261201-1/);
	const all = await list.run(ctx, { which: "active" });
	assert.match(all, /R-20261201-1/);
	assert.match(all, /R-20261201-2/);
});
