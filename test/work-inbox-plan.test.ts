import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { newMonthSkeleton } from "../src/desk/model.ts";
import { parseRegistry, parseRequestNote } from "../src/work-inbox/model.ts";
import { nextRequestId, projectRequests, readPlan, removePlanItem, setCurrentWork, tomorrowLine } from "../src/work-inbox/plan.ts";
import { planNewProject } from "../src/projects/create.ts";
import { DEFAULT_TEMPLATES } from "../src/projects/templates.ts";
import { P_NOTE, P_PATH, P_REG_PATH, P_REGISTRY, REGISTRY, REG_PATH } from "./support/work-inbox-fixtures.ts";

// ── 저장 흐름: Obsidian 저장소만 흉내 낸다 ──
const temp = mkdtempSync(join(tmpdir(), "mylogs-wp-test-")); after(() => rmSync(temp, { recursive: true, force: true }));
const stub = `export class Modal{};export class SuggestModal{};export class Component{};export const moment=Object.assign((d)=>({format:()=>'',isoWeek:()=>1}),{});export function setIcon(){};export function setTooltip(){};export const Platform={isMobile:false};export const requestUrl=async()=>({status:0,text:""});export class App{};export class PluginSettingTab{};export class Setting{};export class Notice{};export class TFile{constructor(path){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\\.[^.]+$/,'');this.extension=(this.name.split('.').pop()||'');this.stat={size:0,mtime:0}}};export class TFolder{constructor(path){this.path=path;this.name=path.split('/').pop();this.children=[]}};export const normalizePath=p=>p.replace(/\\/+/g,'/').replace(/^\\/|\\/$/g,'');`;
const built = await build({ stdin: { contents: `export * from './src/work-inbox/start-work.ts';export {WorkInboxStore} from './src/work-inbox/store.ts';export {readProject} from './src/pinboard/create-actions.ts';export {DEFAULT_SETTINGS} from './src/settings.ts';export {TFile,TFolder} from 'obsidian';`, resolveDir: resolve(import.meta.dirname, "..") }, bundle: true, format: "cjs", platform: "node", write: false, plugins: [{ name: "mock-obsidian", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" })); b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: stub, loader: "js" })); } }] });
const bundle = join(temp, "wp.cjs"); writeFileSync(bundle, built.outputFiles[0].text); const api = createRequire(import.meta.url)(bundle);

const HUB_PLAN = `## 현재 상태
- **단계:** 준비

## 다음 액션
### 예비 플랜
<!-- 1. 주석 안의 줄은 후보가 아니다 -->
(초안)
1. **3화 공개** — 후보: 텃밭 이야기
   - 덧붙인 줄
2. **썸네일 틀** — 하나만
3. 소개 글 — 한 문장

## 막힌 점
- 없음
`;

test("예비 플랜: 제목과 설명, 주석·다음 섹션은 빼고", () => {
	assert.deepEqual(readPlan(HUB_PLAN).map((x) => [x.title, x.detail]), [["3화 공개", "후보: 텃밭 이야기"], ["썸네일 틀", "하나만"], ["소개 글", "한 문장"]]);
	assert.equal(readPlan("## 예비 플랜\n- 하나\n## 막힌 점\n- 없음\n").length, 1);
	assert.deepEqual(readPlan("## 다음 액션\n- [ ] 확인\n"), []);
});

test("예비 플랜에서 빼기: 딸린 줄까지, 번호 다시, 바뀐 줄이면 멈춤", () => {
	const [first] = readPlan(HUB_PLAN);
	const next = removePlanItem(HUB_PLAN, first);
	assert.ok(!next.includes("덧붙인 줄"));
	assert.match(next, /^1\. \*\*썸네일 틀\*\*/m);
	assert.match(next, /^2\. 소개 글/m);
	assert.ok(next.includes("## 막힌 점\n- 없음\n"));
	assert.throws(() => removePlanItem(HUB_PLAN.replace("3화 공개", "4화 공개"), first), /그새 바뀌었어요/);
});

test("지금 하는 업무 줄: 더하고, 있으면 바꾼다", () => {
	const a = setCurrentWork(HUB_PLAN, "R-20261224-1", "2화 공개");
	const b = setCurrentWork(a, "R-20261225-1", "3화 공개");
	assert.equal(b.match(/지금 하는 업무/g)!.length, 1);
	assert.ok(b.includes("- **지금 하는 업무:** [[3화 공개]] (R-20261225-1)"));
	assert.ok(b.includes("- **단계:** 준비"));
});

test("내일 할 한 줄: 안내문만 있으면 빈 것", () => {
	const memo = (t: string) => ({ sections: new Map([["메모", t]]) });
	assert.equal(tomorrowLine(memo("- **내일 할 한 줄:** (하루를 마칠 때 적는다)")), "");
	assert.equal(tomorrowLine(memo("- 다른 메모\n- **내일 할 한 줄:** 그림 두 장 고르기")), "그림 두 장 고르기");
	assert.equal(tomorrowLine(memo("- 내일 할 한 줄: 녹음")), "녹음");
	assert.equal(tomorrowLine({ sections: new Map() }), "");
});

test("순번은 두 업무함을 합쳐 센다", () => {
	assert.equal(nextRequestId("2026-12-01", [REGISTRY, P_REGISTRY]), "R-20261201-3");
	assert.equal(nextRequestId("2026-12-02", [REGISTRY], ["R-20261202-9", "R-20261202-10"]), "R-20261202-11");
	assert.equal(nextRequestId("2026-12-03", []), "R-20261203-1");
});

const DESK = "03 Desk Calendar/2026/2026-12.md", WALL = "02 Wall Calendar/2027.md", PREG = "05 Project Folders/99 작업실/Project Folders Index.md";
const TODAY = "2026-12-01";
function vault() {
	const data = new Map<string, string>(), nodes = new Map<string, any>();
	const folder = (path: string) => { const parts = path.split("/"); for (let n = 1; n <= parts.length; n++) { const p = parts.slice(0, n).join("/"); if (!nodes.has(p)) nodes.set(p, new api.TFolder(p)); } };
	const put = (path: string, text: string) => { folder(path.slice(0, path.lastIndexOf("/"))); data.set(path, text); if (!nodes.has(path)) nodes.set(path, new api.TFile(path)); };
	const host: any = { settings: { ...api.DEFAULT_SETTINGS }, app: { vault: {
		getAbstractFileByPath: (p: string) => nodes.get(p) ?? null,
		getMarkdownFiles: () => [...nodes.values()].filter((f) => f instanceof api.TFile && f.path.endsWith(".md")),
		read: async (f: any) => data.get(f.path), cachedRead: async (f: any) => data.get(f.path),
		createFolder: async (p: string) => folder(p),
		create: async (p: string, t: string) => { if (nodes.has(p)) throw Error("exists " + p); put(p, t); },
		process: async (f: any, fn: (s: string) => string) => { data.set(f.path, fn(data.get(f.path)!)); },
		trash: async (f: any) => { data.delete(f.path); nodes.delete(f.path); },
	} } };
	const plan = planNewProject({ name: "동네 텃밭 영상", id: "P-garden", scope: "개인", area: "취미", kind: "콘텐츠 제작", aliases: "", summary: "텃밭 이야기" }, DEFAULT_TEMPLATES, { activeRoot: "05 Project Folders", today: TODAY });
	for (const f of plan.files) put(f.path, f.content);
	const hub = plan.files[0].path;
	put(hub, plan.files[0].content.replace(/## 현재 상태[\s\S]*?(?=## 막힌 점)/, HUB_PLAN.replace(/## 막힌 점[\s\S]*/, "")));
	put(PREG, "---\nupdated: 2026-12-01\n---\n# Index\n\n## 진행 중\n\n| id | 프로젝트 | 별칭 | 구분 | area | 유형 | 상태 | 목표 | 경로 | 갱신 |\n|---|---|---|---|---|---|---|---|---|---|\n| P-garden | 동네 텃밭 영상 |  | 개인 | 취미 | 콘텐츠 제작 | 진행 |  | " + plan.folder + " | 2026-12-01 |\n\n## 완료\n\n## 변경 기록\n");
	put(P_PATH, P_NOTE); put(P_REG_PATH, P_REGISTRY); put(REG_PATH, REGISTRY);
	put(DESK, newMonthSkeleton(2026, 12, TODAY));
	put("03 Desk Calendar/Desk Calendar Index.md", "---\nupdated: 2026-12-01\n---\n\n## 변경 기록\n");
	put(WALL, "---\nupdated: 2026-12-01\n---\n\n## 2027-01\n\n## 2027-02\n");
	return { host, data, hub };
}

test("업무 시작: 건 노트 · 등록부 · Desk 줄 · 허브 · 프로젝트 기록이 함께 바뀐다", async () => {
	const v = vault(), store = new api.WorkInboxStore(v.host);
	const { p } = await api.readProject(v.host, v.hub);
	const item = readPlan(v.data.get(v.hub)!)[0];
	const id = await api.startWork(v.host, store, p, { title: "3화 공개", outcome: "공개한 3화", due: "2026-12-10", item }, TODAY);
	assert.equal(id, "R-20261201-3");
	const path = "05 Project Folders/개인 업무함/2026/2026-12-01 3화 공개/3화 공개.md";
	const r = parseRequestNote(path, v.data.get(path)!, "개인")!;
	assert.deepEqual([r.id, r.status, r.due, r.project, r.issues], [id, "작성 중", "2026-12-10", "P-garden", []]);
	const row = parseRegistry(v.data.get(P_REG_PATH)!).rows.find((x) => x.get("id") === id)!;
	assert.deepEqual([row.table, row.get("상태"), row.get("마감")], ["진행 중", "작성 중", "2026-12-10"]);
	assert.ok(!v.data.get(P_REG_PATH)!.includes("없던 행"));
	const day = v.data.get(DESK)!.split("### 2026-12-10")[1].split("###")[0];
	assert.ok(day.includes(`- [ ] 3화 공개 — 동네 텃밭 영상, 다시 볼 날 (request:: ${id})`));
	assert.ok(!day.includes("#회사"));
	const hub = v.data.get(v.hub)!;
	assert.deepEqual(readPlan(hub).map((x) => x.title), ["썸네일 틀", "소개 글"]);
	assert.ok(hub.includes(`[[3화 공개]] (${id})`));
	assert.ok(v.data.get(PREG)!.includes(id));
	const snap = await store.load();
	assert.deepEqual(projectRequests(snap.requests, "P-garden").open.map((x: any) => x.id), [id]);
	assert.equal((await store.refsOf(id)).length, 1);
});

test("업무 시작: Desk가 없는 달은 Wall에 넣는다", async () => {
	const v = vault(), store = new api.WorkInboxStore(v.host);
	const { p } = await api.readProject(v.host, v.hub);
	const id = await api.startWork(v.host, store, p, { title: "새해 1화", outcome: "공개", due: "2027-01-05" }, TODAY);
	assert.ok(v.data.get(WALL)!.includes(`- [ ] 01/05 새해 1화 — 동네 텃밭 영상, 다시 볼 날 (request:: ${id})`));
	assert.equal((await store.refsOf(id)).length, 1);
});

test("업무 시작: 플랜이 그새 바뀌거나 값이 모자라면 아무것도 쓰지 않는다", async () => {
	const v = vault(), store = new api.WorkInboxStore(v.host);
	const { p } = await api.readProject(v.host, v.hub);
	const item = readPlan(v.data.get(v.hub)!)[0];
	v.data.set(v.hub, v.data.get(v.hub)!.replace("3화 공개", "3화 촬영"));
	const before = new Map(v.data);
	await assert.rejects(api.startWork(v.host, store, p, { title: "3화 공개", outcome: "공개", due: "2026-12-10", item }, TODAY), /그새 바뀌었어요/);
	await assert.rejects(api.startWork(v.host, store, p, { title: "3화 공개", outcome: "", due: TODAY }, TODAY), /결과물/);
	assert.deepEqual(v.data, before);
});
