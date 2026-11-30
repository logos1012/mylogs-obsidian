import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseFrontmatterText } from "../src/pinboard/model.ts";
import { TEMPLATE_FILES } from "../src/projects/create.ts";
import { readMilestones } from "../src/projects/milestones.ts";
import { TODAY, ROOT, MAIN_TEMPLATE, SUB_TEMPLATE, INDEX, REGISTRY, WHEEL3, HUBS, INPUT, PROJECT, templates } from "./support/pinboard-fixtures.ts";

// Real actions and parsers; only the Obsidian storage adapter is simulated (as in pinboard-flow.test.ts).
const temp=mkdtempSync(join(tmpdir(),"mylogs-plan-test-"));after(()=>rmSync(temp,{recursive:true,force:true}));
const stub=`export class Modal{};export class SuggestModal{};export const moment=Object.assign((d)=>({format:()=>'',isoWeek:()=>1}),{});export function setIcon(){};export function setTooltip(){};export const Platform={isMobile:false};export const requestUrl=async()=>({status:0,text:""});export class App{};export class PluginSettingTab{};export class Setting{};export class Notice{constructor(message){globalThis.__notices?.push(message)}};export class TFile{constructor(path){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\\.md$/,'')}};export class TFolder{constructor(path){this.path=path;this.name=path.split('/').pop();this.children=[]}};export const normalizePath=p=>p.replace(/\\\\/g,'/').replace(/\\/+/g,'/').replace(/^\\/|\\/$/g,'');`;
const result=await build({stdin:{contents:`export * from './src/pinboard/create-actions.ts';export * from './src/projects/actions.ts';export * from './src/projects/milestone-actions.ts';export * from './src/projects/task-actions.ts';export * from './src/projects/plan-actions.ts';export * from './src/desk/actions.ts';export * from './src/pinboard/inline-actions.ts';export * from './src/pinboard/project-rollup.ts';export {DEFAULT_SETTINGS} from './src/settings.ts';export {LUMI_TOOLS} from './src/lumi/tools.ts';export {TFile,TFolder} from 'obsidian';`,resolveDir:resolve(import.meta.dirname,"..")},bundle:true,format:"cjs",platform:"node",write:false,plugins:[{name:"mock-obsidian",setup(b){b.onResolve({filter:/^obsidian$/},()=>({path:"obsidian",namespace:"mock"}));b.onLoad({filter:/.*/,namespace:"mock"},()=>({contents:stub,loader:"js"}));}}]});
const bundle=join(temp,"actions.cjs");writeFileSync(bundle,result.outputFiles[0].text);const api=createRequire(import.meta.url)(bundle);

// 봇이 쓴 줄: `(task:: …)` 없이 묶음 + 4칸 들여쓴 하위.
const TASKS = [
	"## 할 일",
	"<!-- 미배정 할 일 -->",
	"- [ ] 자사몰 세팅 (아임웹) (ms:: M-3f9a1c20)",
	"    - [ ] 자사몰 이름 정하기",
	"    - [ ] 아임웹 결제 붙이기",
	"- [ ] 단독 일 (ms:: M-3f9a1c20)",
	"- [ ] 기존 일 (task:: T-old) (project:: P-newsletter)",
	"",
].join("\n");

function vault(){
	const data=new Map<string,string>(),nodes=new Map<string,any>();
	const addFolder=(path:string)=>{if(!path)return;const parts=path.split("/");for(let n=1;n<=parts.length;n++){const p=parts.slice(0,n).join("/");if(!nodes.has(p))nodes.set(p,new api.TFolder(p));}};
	const put=(path:string,text:string)=>{addFolder(path.slice(0,path.lastIndexOf("/")));data.set(path,text);nodes.set(path,new api.TFile(path));};
	const host:any={settings:{...api.DEFAULT_SETTINGS},app:{}};
	const app=host.app;
	app.metadataCache={getFileCache:(f:any)=>{const t=data.get(f.path)??"";return {frontmatter:parseFrontmatterText(t).data,frontmatterPosition:{end:{offset:t.indexOf("\n---",4)+4}}};}};
	app.vault={
		getAbstractFileByPath:(p:string)=>nodes.get(p)??null,
		getMarkdownFiles:()=>[...nodes.values()].filter(f=>f instanceof api.TFile&&f.path.endsWith(".md")),
		read:async(f:any)=>{if(!data.has(f.path))throw Error("missing "+f.path);return data.get(f.path);},
		cachedRead:async(f:any)=>data.get(f.path),
		createFolder:async(p:string)=>addFolder(p),
		create:async(p:string,t:string)=>{if(nodes.has(p))throw Error("exists "+p);put(p,t);return nodes.get(p);},
		process:async(f:any,fn:(s:string)=>string)=>{if(!data.has(f.path))throw Error("missing");data.set(f.path,fn(data.get(f.path)!));},
		trash:async()=>{},
	};
	app.fileManager={renameFile:async()=>{throw Error("no rename in this test");}};
	put(`${ROOT}/Pinboard Index.md`,INDEX);put(`${ROOT}/_Templates/Main Goal.md`,MAIN_TEMPLATE);put(`${ROOT}/_Templates/Sub Goal.md`,SUB_TEMPLATE);put("05 Project Folders/99 작업실/Project Folders Index.md",REGISTRY);put("12 Flywheel/Flywheel.md",WHEEL3);for(const [k,x] of Object.entries(HUBS))put(k,x);
	for(const [k,f]of Object.entries(TEMPLATE_FILES))put(`05 Project Folders/99 작업실/템플릿/${f}`,templates[k as keyof typeof templates]);
	return {host,data,put};
}
async function setup(){
	const v=vault();
	const main=await api.createGoalFlow(v.host,{input:INPUT},2026,undefined,TODAY);
	const sub=await api.createGoalFlow(v.host,{input:{...INPUT,title:"뉴스레터 첫 발행",measure:"milestone",target:"창간호 발송"},execution:{mode:"new",project:PROJECT}},2026,main.id,TODAY);
	const path=sub.projects[0].slice(2,-2)+".md";
	const {newMonthSkeleton}=await import("../src/desk/model.ts");
	v.put("03 Desk Calendar/2026/2026-10.md",newMonthSkeleton(2026,10,TODAY));
	v.put("03 Desk Calendar/Desk Calendar Index.md","---\nupdated: 2026-10-27\n---\n\n## 변경 기록\n");
	v.put("02 Wall Calendar/Wall Calendar Index.md","---\nupdated: 2026-10-27\n---\n\n## 변경 기록\n");
	// The bot's lines, written straight into the hub.
	const hub=v.data.get(path)!;
	v.data.set(path,/^## 할 일\s*$/m.test(hub)?hub.replace(/^## 할 일[^\n]*\n/m,TASKS.split("\n").slice(0,-1).join("\n")+"\n"):hub.replace(/\n*$/,"\n\n"+TASKS));
	const {p}=await api.readProject(v.host,path);
	return {...v,p,path};
}

/** The fixture hub with one 마일스톤 (no id yet: the link gives it one). */
async function withMilestone(){
	const v=await setup();
	const hub=v.data.get(v.path)!;
	const ms="## 마일스톤\n- [ ] 창간호 발송 (due:: 2026-10-30)\n\n";
	v.data.set(v.path,/^## 마일스톤\s*$/m.test(hub)?hub.replace(/^## 마일스톤[^\n]*\n(?:<!--[^\n]*\n)?/m,m=>m+"- [ ] 창간호 발송 (due:: 2026-10-30)\n"):hub.replace(/^## 할 일/m,ms+"## 할 일"));
	const {p}=await api.readProject(v.host,v.path);
	return {...v,p};
}

test("잇기: an unlinked Desk task (and its week copy) joins the project and a 마일스톤; ms only on the hub row", async()=>{
	const v=await withMilestone();
	const desk="03 Desk Calendar/2026/2026-10.md";
	let d=v.data.get(desk)!;
	d=d.replace(/^## 이달 중\s*\n/m,m=>m+"- [ ] 장소 알아보기 — 카페 세 곳 → W44\n");
	v.data.set(desk,d);
	const {parseMonthFile}=await import("../src/desk/model.ts");
	const md=parseMonthFile(d,2026,10);
	const it=md.during.find((x:any)=>x.item.text.startsWith("장소 알아보기"))!;
	const ms=readMilestones(v.data.get(v.path)!).items.find((m:any)=>m.text==="창간호 발송")!;
	await api.linkCalendarTask(v.host,v.path,ms.line,[{path:desk,index:it.index,line:it.line}],TODAY);
	const after=v.data.get(desk)!;
	const line=after.split("\n").find((l:string)=>l.includes("장소 알아보기"))!;
	assert.match(line,/^- \[ \] 장소 알아보기 — 카페 세 곳 → W44 \(task:: T-[\w-]+\) \(project:: P-newsletter\)$/);
	assert.doesNotMatch(line,/ms::/);
	const id=/task:: (T-[\w-]+)/.exec(line)![1];
	const hub=v.data.get(v.path)!;
	const msId=/\(ms:: (M-[0-9a-f]{8})\)/.exec(hub.split("\n").find((l:string)=>l.startsWith("- [ ] 창간호 발송"))!)![1];
	assert.ok(hub.split("\n").some((l:string)=>l===`- 장소 알아보기 — 카페 세 곳 (task:: ${id}) (project:: P-newsletter) (ms:: ${msId})`),hub);
	// Linked to another project → refused, nothing written.
	const before=new Map(v.data);
	const l2=after.split("\n").indexOf(line);
	await assert.rejects(api.linkCalendarTask(v.host,v.path,null,[{path:desk,index:l2,line:line.replace("P-newsletter","P-other")}],TODAY),/바뀌었어요|다른 프로젝트/);
	assert.deepEqual(v.data,before);
});

test("＋ 할 일: a hub row linked to the 마일스톤, put on the month's 인박스", async()=>{
	const v=await withMilestone();
	const ms=readMilestones(v.data.get(v.path)!).items.find((m:any)=>m.text==="창간호 발송")!;
	await api.addPlannedTask(v.host,v.path,ms.line,"발송 테스트 메일",  "2026-10",TODAY);
	const hub=v.data.get(v.path)!;
	const row=hub.split("\n").find((l:string)=>l.includes("발송 테스트 메일")&&l.includes("task::"))!;
	assert.match(row,/^- 발송 테스트 메일 \(task:: T-[\w-]+\) \(project:: P-newsletter\) \(ms:: M-[0-9a-f]{8}\)$/);
	const desk=v.data.get("03 Desk Calendar/2026/2026-10.md")!;
	const inbox=desk.slice(desk.indexOf("## 이달 중"),desk.indexOf("## W"));
	assert.match(inbox,/- \[ \] 발송 테스트 메일 \(task:: T-[\w-]+\) \(project:: P-newsletter\)\n/);
	assert.doesNotMatch(inbox,/ms::/);
});

test("Wall 인박스 → 프로젝트 (달 없이): a hub row only, no calendar line", async()=>{
	const v=await withMilestone();
	const before=v.data.get("03 Desk Calendar/2026/2026-10.md")!;
	await api.addPlannedTask(v.host,v.path,null,"구독자 설문 문항 정리",null,TODAY);
	const hub=v.data.get(v.path)!;
	assert.ok(hub.split("\n").some((l:string)=>l.includes("구독자 설문 문항 정리")&&!l.includes("→")));
	assert.equal(v.data.get("03 Desk Calendar/2026/2026-10.md"),before);
});

test("Wall 인박스 → 프로젝트 행 × 달: hub row and the month's 인박스", async()=>{
	const v=await withMilestone();
	await api.addPlannedTask(v.host,v.path,null,"구독자 설문 문항 정리","2026-10",TODAY);
	const desk=v.data.get("03 Desk Calendar/2026/2026-10.md")!;
	assert.match(desk.slice(desk.indexOf("## 이달 중"),desk.indexOf("## W")),/- \[ \] 구독자 설문 문항 정리 \(task:: T-[\w-]+\) \(project:: P-newsletter\)\n/);
});
