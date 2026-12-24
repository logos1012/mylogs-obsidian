import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addMaterials, dispositionFor, dropMaterial, expiresFor, formatMaterial, type Material, MATERIALS_PREFIX, materialKey, MAX_BYTES, newMaterial, newMaterialsNote, ONE_SHOT_BYTES, parseMaterial, projectDir, readMaterials, requestDir, sizeLabel } from "../src/projects/materials.ts";
import { headerOf, mimeOf, presignGet, putPrivate } from "../src/studio/s3.ts";
import { PART_BYTES, planParts } from "../src/studio/s3-multipart.ts";

// Real actions and parsers; only the vault storage, the network and the browser are simulated.

const temp = mkdtempSync(join(tmpdir(), "mylogs-materials-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
const stub = `export class Modal{};export class SuggestModal{};export const moment=Object.assign((d)=>({format:()=>'',isoWeek:()=>1}),{});export function setIcon(){};export function setTooltip(){};export const Platform={isMobile:false,isDesktopApp:true};export const requestUrl=async()=>{throw new Error("no network in tests")};export class App{};export class PluginSettingTab{};export class Setting{};export class Notice{};export class TFile{constructor(path){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\\.md$/,'')}};export class TFolder{constructor(path){this.path=path;this.name=path.split('/').pop();this.children=[]}};export const normalizePath=p=>p.replace(/\\\\/g,'/').replace(/\\/+/g,'/').replace(/^\\/|\\/$/g,'');`;
const result = await build({ stdin: { contents: `export * from './src/projects/materials-actions.ts';export {projectOwner} from './src/projects/materials-owner.ts';export {readProject,exclusive} from './src/pinboard/create-actions.ts';export {DEFAULT_SETTINGS} from './src/settings.ts';export {TFile,TFolder} from 'obsidian';`, resolveDir: resolve(import.meta.dirname, "..") }, bundle: true, format: "cjs", platform: "node", write: false, plugins: [{ name: "mock-obsidian", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" })); b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: stub, loader: "js" })); } }] });
writeFileSync(join(temp, "actions.cjs"), result.outputFiles[0].text);
const api = createRequire(import.meta.url)(join(temp, "actions.cjs"));

const NOW = new Date(2026, 11, 24, 10, 15, 30);
const make = (name: string, o: Partial<{ dir: string; folder: string; size: number; random: string }> = {}): Material => newMaterial({ dir: "P-newsletter", name, size: 3_355_443, bucket: "test-bucket", now: NOW, random: "a1b2c3", ...o });
const DAY = "2026-12-24";

// ───────────────────────── pure ─────────────────────────

test("one line is written in the agreed form", () => {
	assert.equal(formatMaterial(make("제안서.pdf")), "- 2026-12-24 [제안서.pdf](s3://test-bucket/private/projects/P-newsletter/20261224-101530-a1b2c3-제안서.pdf) · 3.2MB");
});

test("write → read gives the same material for awkward names", () => {
	for (const name of ["제안서 (최종) [2차].pdf", "a b  c.hwp", "100%.xlsx", "50%25 off.docx", "%%숨김%%.pdf", "x](s3://evil/y).pdf", "back\\slash.txt", "별*표*_밑줄_`코드`.md", "이모지 🎬.mp4", "확장자없음", ".env", "a.tar.gz", "가".repeat(300) + ".pptx", "50% · 3.2MB.pdf", "따옴표'\"<b>.html"]) {
		const m = make(name);
		const back = parseMaterial(formatMaterial(m));
		assert.ok(back, name);
		const { raw: _r, memo, ...rest } = back;
		assert.deepEqual(rest, m);
		assert.equal(memo, "");
		assert.equal(rest.name, name);
		assert.ok(new TextEncoder().encode(m.key).length < 1024);
		assert.match(formatMaterial(m), /\]\(s3:\/\/[^\s()]+\) · /);
	}
	// 손으로 고친 주소도: 인코딩된 공백과 괄호.
	const k = "private/projects/P-1/a (1) 한글.pdf";
	assert.equal(parseMaterial(formatMaterial({ ...make("x.pdf"), key: k }))?.key, k);
});

test("맥의 풀어쓴 한글과 줄바꿈은 한 줄로 정리된다", () => {
	assert.equal(make("제안서.pdf".normalize("NFD")).name, "제안서.pdf");
	assert.equal(make("제안서.pdf".normalize("NFD")).key, make("제안서.pdf").key);
	assert.equal(formatMaterial(make("a\nb\r\n- [x].pdf")).split(/\r?\n/).length, 1);
});

test("the key always stays under private/projects/", () => {
	for (const id of ["P-1", "../../artifacts/studio", "a/b", "..%2f..", "P-1/../../x", "\\..\\x"]) {
		for (const name of ["a.pdf", "../../../etc/passwd", "/abs.pdf", "..", "a/b.pdf"]) {
			const key = materialKey(projectDir(id), name, NOW, "a1b2c3");
			assert.ok(key.startsWith(MATERIALS_PREFIX), key);
			assert.equal(key.split("/").length, 4, key);
			assert.ok(!key.split("/").some((s) => s === "" || s === "." || s === ".."), key);
		}
	}
	for (const id of ["", "..", "/", "../.."]) {
		assert.throws(() => projectDir(id), /프로젝트 id/);
		assert.throws(() => requestDir(id), /건에 id/);
	}
	for (const id of ["R-20261201-1", "../../x", "a/b"]) assert.match(materialKey(requestDir(id), "../a.pdf", NOW, "a1b2c3"), /^private\/projects\/inbox\/[^/.]+\/20261224-101530-a1b2c3-a\.pdf$/);
	// 업무함 폴더와 같은 이름의 프로젝트는 다른 폴더를 쓴다. 다른 어떤 프로젝트 id도 그 이름이 되지 않는다.
	for (const id of ["inbox", "/inbox/", "-inbox", "inbox."]) assert.equal(projectDir(id), "-inbox");
	assert.ok(parseMaterial(formatMaterial(make("a.pdf", { dir: projectDir("inbox") }))));
});

test("same name, same second: the random part keeps the keys apart", () => {
	assert.notEqual(make("a.pdf", { random: "000001" }).key, make("a.pdf", { random: "000002" }).key);
});

test("other links and broken lines are not materials", () => {
	for (const l of ["- 2026-12-24 [a](https://example.com/a.pdf) · 1MB", "- 2026-12-24 [a](s3://b-1/artifacts/studio/a.pdf) · 1MB", "- 2026-12-24 [a](s3://b-1/private/projects/../../x) · 1MB", "- 2026-12-24 [a](s3://b-1/private/projects/%2e%2e/x)", "- 2026-12-24 [a](s3://b-1/private/projects/P/%E0%A4%A.pdf)", "- [ ] 할 일", "- 2026-12-24 [a](s3://evil.com/x@b/private/projects/a)", ""]) assert.equal(parseMaterial(l), null, l);
	const memo = parseMaterial(`${formatMaterial(make("a.pdf"))} 꼭 읽기`);
	assert.equal(memo?.memo, "꼭 읽기");
});

test("adding and taking out keep everything else in the note", () => {
	const mine = ["---", "type: project-materials", "tags: [a, b]", "updated: 2026-12-01", "---", "", "# 참고자료", "내 메모  ", "", formatMaterial(make("old.pdf")) + " 중요", "    - 3쪽만 보면 됨", "", "## 더 볼 것", "- https://example.com", "끝"].join("\r\n");
	const m = make("new.hwp", { random: "ffffff" });
	const added = addMaterials(mine, [m], DAY);
	assert.equal(added, mine.replace("updated: 2026-12-01", "updated: 2026-12-24").replace("보면 됨\r\n", `보면 됨\r\n${formatMaterial(m)}\r\n`));
	assert.equal(addMaterials(added, [m], DAY), added);
	assert.equal(dropMaterial(added, { raw: formatMaterial(m) }, DAY), mine.replace("2026-12-01", DAY));
	assert.equal(dropMaterial(added, { raw: formatMaterial(m) + " 바뀜" }, DAY), null);
	assert.equal(dropMaterial(added, { raw: "끝" }, DAY), null);
	assert.deepEqual(readMaterials(added).map((x) => x.name), ["new.hwp", "old.pdf"]);
	// 줄바꿈 없이 끝나는, 자료가 없던 노트.
	assert.equal(addMaterials("메모", [m], DAY), `메모\n\n${formatMaterial(m)}\n`);
	assert.equal(readMaterials(addMaterials(newMaterialsNote("P-1", DAY), [m], DAY)).length, 1);
});

test("임시 주소의 수명: 영상·음성만 1시간, 나머지는 5분", () => {
	for (const x of ["mp4", "MOV", "webm", "m4v", "mp3", "m4a", "wav"]) assert.equal(expiresFor(`private/projects/P/a.${x}`), 3600, x);
	for (const x of ["pdf", "hwp", "hwpx", "docx", "xlsx", "pptx", "png", "jpg", "zip", "txt"]) assert.equal(expiresFor(`private/projects/P/a.${x}`), 300, x);
	assert.equal(expiresFor("private/projects/P/확장자없음"), 300);
});

test("한글·오피스는 원래 이름으로 내려받고, PDF·그림은 바로 보인다", () => {
	const hwp = dispositionFor(make("보고서 (최종).hwp"));
	assert.match(hwp, /^attachment; /);
	assert.equal(decodeURIComponent(hwp.split("UTF-8''")[1]), "보고서 (최종).hwp");
	assert.doesNotMatch(hwp.split("UTF-8''")[1], /[()'\s]/);
	for (const n of ["a.docx", "a.xlsx", "a.pptx", "a.hwpx", "a.html", "a.svg", "a.zip"]) assert.match(dispositionFor(make(n)), /^attachment/, n);
	for (const n of ["a.pdf", "a.png", "a.mp4", "a.m4a"]) assert.match(dispositionFor(make(n)), /^inline/, n);
	assert.match(dispositionFor({ ...make("a.hwp"), name: "고친 이름" }), /\.hwp$/);
	for (const x of ["hwp", "hwpx", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "mp3", "m4a", "wav"]) assert.notEqual(mimeOf(`a.${x}`), "application/octet-stream", x);
});

test("sizes", () => {
	assert.deepEqual([1, 2048, 1024 * 1024, 3_355_443, 1024 ** 3, 5 * 1024 ** 3].map(sizeLabel), ["1KB", "2KB", "1.0MB", "3.2MB", "1.0GB", "5.0GB"]);
});

const CONFIG = { bucket: "test-bucket", region: "ap-northeast-2", prefix: "artifacts/studio", accessKeyId: "AK", secretAccessKey: "SK" };
test("presignGet matches the AWS SigV4 documented example", async () => {
	const u = await presignGet(
		{ bucket: "examplebucket", region: "us-east-1", prefix: "", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
		"test.txt",
		{ expires: 86400, now: new Date("2013-05-24T00:00:00Z"), hostName: "examplebucket.s3.amazonaws.com" },
	);
	assert.equal(
		u,
		"https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
	);
});

test("presignGet signs the file name; putPrivate refuses anything outside private/", async () => {
	const u = new URL(await presignGet(CONFIG, "private/projects/P/a.hwp", { expires: 300, disposition: "attachment; filename*=UTF-8''%EA%B0%80.hwp" }));
	assert.equal(u.searchParams.get("response-content-disposition"), "attachment; filename*=UTF-8''%EA%B0%80.hwp");
	assert.equal(u.searchParams.get("X-Amz-Expires"), "300");
	for (const key of ["artifacts/studio/a.pdf", "private/../a.pdf", "private//a", "/private/a"]) await assert.rejects(putPrivate(CONFIG, async () => assert.fail("must not send"), key, new ArrayBuffer(1), "x"), /비공개/);
});

// ───────────────────────── actions ─────────────────────────

const FOLDER = "05 Project Folders/회사/뉴스레터 창간";
const NOTE = `${FOLDER}/99 작업실/10 자료/참고자료.md`;
const hub = (scope = "회사") => `---\ntype: project\nid: P-newsletter\ntitle: 뉴스레터 창간\nscope: ${scope}\nstatus: 진행\n---\n\n# 뉴스레터 창간\n`;

async function setup(o: { folder?: string; scope?: string } = {}) {
	const folder = o.folder ?? FOLDER;
	const data = new Map<string, string>(), nodes = new Map<string, any>(), local = new Map<string, any>();
	const hooks: { beforeWrite?: (path: string) => void } = {};
	const addFolder = (path: string) => path.split("/").forEach((_, i, a) => { const p = a.slice(0, i + 1).join("/"); if (!nodes.has(p)) nodes.set(p, new api.TFolder(p)); });
	const put = (path: string, text: string) => { addFolder(path.slice(0, path.lastIndexOf("/"))); data.set(path, text); nodes.set(path, new api.TFile(path)); };
	const app: any = {
		loadLocalStorage: (k: string) => structuredClone(local.get(k) ?? null),
		saveLocalStorage: (k: string, v: any) => void (v === null ? local.delete(k) : local.set(k, structuredClone(v))),
		vault: {
			getAbstractFileByPath: (p: string) => nodes.get(p) ?? null,
			getMarkdownFiles: () => [...nodes.values()].filter((f) => f instanceof api.TFile),
			read: async (f: any) => data.get(f.path),
			createFolder: async (p: string) => addFolder(p),
			create: async (p: string, t: string) => { hooks.beforeWrite?.(p); if (data.has(p)) throw Error(`exists ${p}`); put(p, t); },
			process: async (f: any, fn: (s: string) => string) => { hooks.beforeWrite?.(f.path); data.set(f.path, fn(data.get(f.path)!)); },
			trash: async (f: any) => void nodes.delete(f.path),
		},
	};
	const host: any = { app, settings: structuredClone(api.DEFAULT_SETTINGS) };
	const path = `${folder}/${folder.split("/").pop()}.md`;
	put(path, hub(o.scope));
	const { p } = await api.readProject(host, path);
	const owner = api.projectOwner(p);
	const sent: { url: string; method: string; headers: Record<string, string>; body?: ArrayBuffer }[] = [], opened: string[] = [];
	let answer: (r: { url: string; method: string }) => { status: number; text: string } = () => ({ status: 200, text: "" });
	let n = 0;
	const deps = {
		send: async (r: any) => { sent.push(r); return answer(r); },
		config: () => CONFIG,
		now: () => NOW,
		random: () => String(++n).padStart(6, "0"),
		wait: async () => {},
		open: (u: string) => void opened.push(u),
		desktop: () => true,
	};
	return { host, p, path, data, put, local, hooks, deps, sent, opened, reply: (f: typeof answer) => { answer = f; }, state: () => api.materialsState(host, p.id), o: owner, list: async () => (await api.loadMaterials(host, owner)).items, upload: (files: any[], d = {}, folder = "") => api.uploadMaterials(host, owner, files, folder, { ...deps, ...d }), note: () => data.get(NOTE) };
}
const file = (name: string, size = 2048) => new File([new Uint8Array(size)], name);
const denied = { status: 403, text: "<Error><Code>AccessDenied</Code><Message>User: arn:aws:iam::1:user/x is not authorized</Message></Error>" };

test("upload: a private PUT, then one note with a line per file", async () => {
	const v = await setup();
	assert.equal(await v.upload([file("제안서 (최종).pdf"), file("제안서 (최종).pdf"), file("견적.hwp")]), 3);
	assert.deepEqual(v.sent.map((r) => r.method), ["PUT", "PUT", "PUT"]);
	assert.equal(new Set(v.sent.map((r) => r.url)).size, 3);
	for (const r of v.sent) assert.ok(r.url.startsWith("https://test-bucket.s3.ap-northeast-2.amazonaws.com/private/projects/P-newsletter/20261224-101530-"), r.url);
	assert.equal(v.sent[2].headers["content-type"], "application/x-hwp");
	const list = await v.list();
	assert.deepEqual(list.map((m: Material) => m.name), ["견적.hwp", "제안서 (최종).pdf", "제안서 (최종).pdf"]);
	assert.match(v.note()!, /^---\ntype: project-materials\nproject: P-newsletter\n/);
	assert.doesNotMatch(v.note()!, /X-Amz|https:/);
	assert.equal(v.local.size, 0);
	assert.equal(v.data.size, 2);
});

test("5GB is the limit, and exactly 16MB still goes up in one request", async () => {
	const v = await setup();
	const big = { name: "big.mov", size: MAX_BYTES + 1, arrayBuffer: () => assert.fail("must not read"), slice: () => assert.fail("must not read") };
	assert.equal(await v.upload([big, file("딱 맞음.zip", ONE_SHOT_BYTES)]), 1);
	assert.deepEqual(v.sent.map((r) => r.method), ["PUT"]);
	assert.equal(new URL(v.sent[0].url).search, "");
	assert.deepEqual(v.state().problems.map((x: any) => x.names), [["big.mov"]]);
	assert.match(v.state().problems[0].why, /5GB가 넘어요/);
});

test("one failed file does not undo the others", async () => {
	const v = await setup();
	v.reply((r) => (r.url.includes("-b.") ? { status: 503, text: "" } : { status: 200, text: "" }));
	const folderDrop = { name: "폴더", size: 96, arrayBuffer: async () => { throw new Error("NotFoundError"); } };
	assert.equal(await v.upload([file("a.pdf"), file("b.pdf"), folderDrop, file("빈.txt", 0), file("c.pdf")]), 2);
	assert.deepEqual((await v.list()).map((m: Material) => m.name), ["c.pdf", "a.pdf"]);
	assert.deepEqual(v.state().problems.flatMap((x: any) => x.names), ["b.pdf", "폴더", "빈.txt"]);
});

test("403: says the permission that is missing, stops, and writes nothing", async () => {
	const v = await setup();
	v.reply(() => denied);
	assert.equal(await v.upload([file("a.pdf"), file("b.pdf")]), 0);
	assert.equal(v.sent.length, 1);
	assert.deepEqual(v.state().problems.map((x: any) => x.names), [["a.pdf", "b.pdf"]]);
	assert.match(v.state().problems[0].why, /403.*private\/projects\/\*.*s3:PutObject/);
	assert.doesNotMatch(v.state().problems[0].why, /arn:/);
	assert.equal(v.note(), undefined);
	v.reply(() => ({ status: 403, text: "<Code>SignatureDoesNotMatch</Code>" }));
	await v.upload([file("a.pdf")]);
	assert.match(v.state().problems[0].why, /키가 맞지 않아요/);
});

test("no keys: says where to put them", async () => {
	const v = await setup();
	const config = () => ({ ...CONFIG, secretAccessKey: "" });
	assert.equal(await v.upload([file("a.pdf")], { config }), 0);
	assert.equal(v.state().problems[0].why, api.NEED_KEYS);
	await assert.rejects(api.openMaterial(v.host, make("a.pdf"), { ...v.deps, config }), { message: api.NEED_KEYS });
	assert.equal(v.sent.length, 0);
});

test("note write fails: the upload is kept and only the note is written again", async () => {
	const v = await setup();
	v.hooks.beforeWrite = () => { throw new Error("disk"); };
	assert.equal(await v.upload([file("a.pdf"), file("b.pdf")]), 0);
	assert.equal(v.sent.length, 2);
	assert.deepEqual(v.state().pending.map((m: Material) => m.name), ["a.pdf", "b.pdf"]);
	assert.equal(await api.retryPending(v.host, v.o, v.deps), false);
	// 앱을 껐다 켜도 남는다: 새 app 객체, 같은 기기 저장소.
	const again = { ...v.host, app: { ...v.host.app } };
	assert.equal(api.materialsState(again, v.p.id).pending.length, 2);
	assert.doesNotMatch(JSON.stringify([...v.local]), /X-Amz|https:/);
	v.hooks.beforeWrite = undefined;
	assert.equal(await api.retryPending(again, v.o, v.deps), true);
	assert.equal(v.sent.length, 2);
	assert.equal((await v.list()).length, 2);
	assert.equal(v.local.size, 0);
	// 앞 화면의 상태로 한 번 더 눌러도 두 번 적지 않는다.
	assert.equal(await api.retryPending(v.host, v.o, v.deps), true);
	assert.equal((await v.list()).length, 2);
});

test("someone edits the note while we save: their text stays and our line is added", async () => {
	const v = await setup();
	v.put(NOTE, "# 참고자료\n");
	let once = true;
	v.hooks.beforeWrite = (p) => { if (once && p === NOTE) { once = false; v.data.set(NOTE, "# 참고자료\n\n다른 기기에서 쓴 메모\n"); } };
	assert.equal(await v.upload([file("a.pdf")]), 1);
	assert.match(v.note()!, /다른 기기에서 쓴 메모\n\n- 2026-12-24 \[a\.pdf\]/);
	// 계속 바뀌면 덮어쓰지 않고 기다린다.
	let n = 0;
	v.hooks.beforeWrite = () => v.data.set(NOTE, `남의 글 ${++n}\n`);
	assert.equal(await v.upload([file("b.pdf")]), 0);
	assert.equal(v.note(), "남의 글 3\n");
	assert.equal(v.state().pending.length, 1);
});

test("two drops at once run one after the other", async () => {
	const v = await setup();
	assert.deepEqual(await Promise.all([v.upload([file("a.pdf")]), v.upload([file("b.pdf")])]), [1, 1]);
	assert.equal((await v.list()).length, 2);
	assert.equal(v.state().running, 0);
});

test("목록에서 빼기: the line only, never S3; refused when the line changed", async () => {
	const v = await setup();
	await v.upload([file("a.pdf"), file("b.pdf")]);
	const [b, a] = await v.list();
	const sent = v.sent.length;
	await api.removeMaterial(v.host, v.o, b, v.deps);
	assert.deepEqual((await v.list()).map((m: Material) => m.name), ["a.pdf"]);
	assert.equal(v.sent.length, sent);
	v.data.set(NOTE, v.note()!.replace(a.raw, `${a.raw} 새 메모`));
	const now = v.note();
	await assert.rejects(api.removeMaterial(v.host, v.o, a, v.deps), /바뀌었어요/);
	assert.equal(v.note(), now);
});

test("보관된 프로젝트: reads and opens, never writes or uploads", async () => {
	const v = await setup({ folder: "10 Archive Box/Projects/회사/뉴스레터 창간" });
	assert.equal(v.p.archived, true);
	v.put(`${v.p.folder}/99 작업실/10 자료/참고자료.md`, formatMaterial(make("a.pdf")) + "\n");
	const [m] = await v.list();
	assert.equal(await v.upload([file("b.pdf")]), 0);
	assert.match(v.state().problems[0].why, /보관된/);
	await assert.rejects(api.createFolder(v.host, v.o, "계약", v.deps), /보관된/);
	await assert.rejects(api.removeMaterial(v.host, v.o, m, v.deps), /보관된/);
	assert.equal(v.sent.length, 0);
	await api.openMaterial(v.host, m, v.deps);
	assert.equal(v.opened.length, 1);
});

test("개인 프로젝트도 똑같이 된다", async () => {
	const v = await setup({ folder: "05 Project Folders/개인/뉴스레터 창간", scope: "개인" });
	assert.equal(await v.upload([file("a.pdf")]), 1);
	assert.match(v.sent[0].url, /\/private\/projects\/P-newsletter\//);
	assert.ok(v.data.has("05 Project Folders/개인/뉴스레터 창간/99 작업실/10 자료/참고자료.md"));
	await api.removeMaterial(v.host, v.o, (await v.list())[0], v.deps);
	assert.equal((await v.list()).length, 0);
});

// ───────────────────────── folders ─────────────────────────

test("폴더: 만들기 · 넣기 · 옮기기 · 이름 바꾸기 · 없애기는 노트만 바꾸고 S3는 부르지 않는다", async () => {
	const v = await setup();
	const all = () => api.loadMaterials(v.host, v.o);
	const at = async () => Object.fromEntries((await v.list()).map((m: Material) => [m.name, m.folder]));
	await api.createFolder(v.host, v.o, " 계약 ", v.deps);
	assert.deepEqual(await all(), { items: [], folders: ["계약"] });
	await v.upload([file("a.pdf")], {}, "계약");
	await v.upload([file("b.pdf")]);
	assert.deepEqual(await at(), { "a.pdf": "계약", "b.pdf": "" });
	const keys = (await v.list()).map((m: Material) => m.key).sort(), sent = v.sent.length;
	const pick = async (n: string) => (await v.list()).find((m: Material) => m.name === n);
	await api.moveToFolder(v.host, v.o, await pick("b.pdf"), "계약", false, v.deps);
	await api.moveToFolder(v.host, v.o, await pick("a.pdf"), "영상", true, v.deps);
	assert.deepEqual(await at(), { "a.pdf": "영상", "b.pdf": "계약" });
	await api.changeFolderName(v.host, v.o, "영상", "영상 #2", v.deps);
	assert.deepEqual(await all().then((x: any) => x.folders), ["계약", "영상 #2"]);
	await api.dissolveFolder(v.host, v.o, "영상 #2", v.deps);
	await api.moveToFolder(v.host, v.o, await pick("b.pdf"), "", false, v.deps);
	assert.deepEqual(await at(), { "a.pdf": "", "b.pdf": "" });
	assert.deepEqual((await all()).folders, ["계약"]);
	assert.deepEqual((await v.list()).map((m: Material) => m.key).sort(), keys);
	assert.equal(v.sent.length, sent);
	await assert.rejects(api.createFolder(v.host, v.o, "계약", v.deps), /같은 이름/);
	await assert.rejects(api.dissolveFolder(v.host, v.o, "없음", v.deps), /바뀌었어요/);
	await assert.rejects(api.moveToFolder(v.host, v.o, await pick("a.pdf"), "없음", false, v.deps), /바뀌었어요/);
});

test("올리는 도중 폴더 이름이 바뀌거나 없어지면 폴더 밖에 적는다", async () => {
	const v = await setup();
	await api.createFolder(v.host, v.o, "계약", v.deps);
	let go!: () => void;
	const run = v.upload([file("a.pdf")], { send: () => new Promise((ok) => (go = () => ok({ status: 200, text: "" }))) }, "계약");
	await until(() => !!go);
	// 올리는 중에도 폴더 일은 기다리지 않는다.
	await api.changeFolderName(v.host, v.o, "계약", "계약서", v.deps);
	go();
	assert.equal(await run, 1);
	const { items, folders } = await api.loadMaterials(v.host, v.o);
	assert.deepEqual([items[0].name, items[0].folder, folders], ["a.pdf", "", ["계약서"]]);
});

test("앱을 껐다 켠 뒤의 「다시 적기」도 폴더를 기억하고, 예전 저장값은 폴더 밖에 적는다", async () => {
	const v = await setup();
	await api.createFolder(v.host, v.o, "계약", v.deps);
	v.hooks.beforeWrite = () => { throw new Error("disk"); };
	assert.equal(await v.upload([file("a.pdf")], {}, "계약"), 0);
	v.hooks.beforeWrite = undefined;
	const [key, kept] = [...v.local][0];
	assert.equal(kept["P-newsletter"][0].folder, "계약");
	kept["P-newsletter"].push(make("old.pdf"));
	assert.ok(!("folder" in kept["P-newsletter"][1]));
	v.local.set(key, kept);
	const again = { ...v.host, app: { ...v.host.app } };
	assert.equal(await api.retryPending(again, v.o, v.deps), true);
	assert.deepEqual((await v.list()).map((m: Material) => [m.name, m.folder]).sort(), [["a.pdf", "계약"], ["old.pdf", ""]]);
	assert.equal(v.local.size, 0);
});

test("폴더 일 도중 다른 기기가 노트를 고치면 그 글 위에 다시 한다", async () => {
	const v = await setup();
	await api.createFolder(v.host, v.o, "계약", v.deps);
	await v.upload([file("a.pdf")]);
	const [a] = await v.list();
	let once = true;
	v.hooks.beforeWrite = (p) => { if (once && p === NOTE) { once = false; v.data.set(NOTE, `${v.note()}\n남의 메모\n`); } };
	await api.moveToFolder(v.host, v.o, a, "계약", false, v.deps);
	assert.match(v.note()!, /남의 메모/);
	assert.equal((await v.list())[0].folder, "계약");
	// 옮기려던 줄이 그새 바뀌면 그대로 둔다.
	v.data.set(NOTE, v.note()!.replace(a.raw, `${a.raw} 새 메모`));
	const now = v.note();
	await assert.rejects(api.moveToFolder(v.host, v.o, { ...a, folder: "계약" }, "", false, v.deps), /바뀌었어요/);
	assert.equal(v.note(), now);
	let n = 0;
	v.hooks.beforeWrite = () => v.data.set(NOTE, `남의 글 ${++n}\n`);
	await assert.rejects(api.createFolder(v.host, v.o, "새것", v.deps), (e: Error) => /적지 못했어요/.test(e.message) && !e.message.includes(NOTE));
	assert.equal(v.note(), "남의 글 3\n");
});

test("the project was renamed during the upload: the line goes to its new folder", async () => {
	const v = await setup();
	v.reply(() => {
		if (v.data.has(v.path)) {
			v.data.delete(v.path);
			v.host.app.vault.trash({ path: v.path });
			v.put("05 Project Folders/회사/새 이름/새 이름.md", hub());
		}
		return { status: 200, text: "" };
	});
	assert.equal(await v.upload([file("a.pdf")]), 1);
	assert.ok(v.data.has("05 Project Folders/회사/새 이름/99 작업실/10 자료/참고자료.md"));
	assert.equal(v.note(), undefined);
});

test("open: signed again on every click, 5 minutes or 1 hour, and never in an error", async () => {
	const v = await setup();
	let t = NOW.getTime();
	const deps = { ...v.deps, now: () => new Date((t += 1000)) };
	const m = make("보고서.hwp");
	await api.openMaterial(v.host, m, deps);
	await api.openMaterial(v.host, m, deps);
	await api.openMaterial(v.host, make("인터뷰.m4a"), deps);
	const q = v.opened.map((u) => new URL(u).searchParams);
	assert.deepEqual(q.map((x) => x.get("X-Amz-Expires")), ["300", "300", "3600"]);
	assert.notEqual(q[0].get("X-Amz-Signature"), q[1].get("X-Amz-Signature"));
	assert.match(q[0].get("response-content-disposition")!, /^attachment/);
	assert.deepEqual(v.sent.map((r) => r.method), ["HEAD", "HEAD", "HEAD"]);
	await assert.rejects(api.openMaterial(v.host, m, { ...deps, open: (u: string) => { throw new Error(`failed ${u}`); } }), (e: Error) => !/https?:|X-Amz/.test(e.message));
	v.reply(() => ({ status: 403, text: "" }));
	await assert.rejects(api.openMaterial(v.host, m, deps), /403.*s3:GetObject/);
	assert.equal(v.opened.length, 3);
	// 휴대폰: 묻지 않고 바로 연다.
	const before = v.sent.length;
	await api.openMaterial(v.host, m, { ...deps, desktop: () => false });
	assert.equal(v.sent.length, before);
	assert.equal(v.opened.length, 4);
	assert.doesNotMatch(JSON.stringify([...v.data, ...v.local]), /X-Amz/);
});

// ───────────────────────── big files: S3 multipart ─────────────────────────

const MB = 1024 * 1024;
const tick = () => new Promise((r) => setImmediate(r));
const until = async (ok: () => boolean) => { for (const end = Date.now() + 5000; Date.now() < end; await tick()) if (ok()) return; assert.fail("timed out"); };

/** A File of any size that holds nothing: only slices can be read, and it counts what is read and not sent yet. */
function bigFile(name: string, size: number, onRead = () => {}) {
	const slices: [number, number][] = [];
	return { name, size, slices, arrayBuffer: () => assert.fail("the whole file must never be read"), slice: (a: number, b: number) => ({ arrayBuffer: async () => { slices.push([a, b]); onRead(); return new ArrayBuffer(b - a); } }) };
}

type Req = { url: string; method: string; headers: Record<string, string>; body?: ArrayBuffer };
type Res = { status: number; text: string; headers?: Record<string, string> };
/** Answers like S3. `on` may answer first (or throw); `hold` keeps parts in the air until released. */
function fakeS3(o: { on?: (kind: string, part: number, tries: number, r: Req) => Res | void; hold?: boolean } = {}) {
	const s = { log: [] as string[], now: 0, most: 0, bytes: 0, mostBytes: 0, done: "", held: [] as (() => void)[], reqs: [] as Req[] };
	const tries = new Map<string, number>(), got = new Map<number, number>();
	const send = async (r: Req): Promise<Res> => {
		const q = new URL(r.url).searchParams;
		const part = Number(q.get("partNumber") ?? 0);
		const kind = r.method === "HEAD" ? "head" : r.method === "DELETE" ? "abort" : q.has("uploads") ? "create" : part ? "part" : r.method === "POST" ? "complete" : "put";
		const id = kind + (part || "");
		s.log.push(id);
		s.reqs.push(r);
		tries.set(id, (tries.get(id) ?? 0) + 1);
		if (kind === "part") {
			s.most = Math.max(s.most, ++s.now);
			s.mostBytes = Math.max(s.mostBytes, (s.bytes += r.body!.byteLength));
			await (o.hold ? new Promise<void>((ok) => s.held.push(ok)) : new Promise((ok) => setTimeout(ok, 20)));
			s.now--;
			s.bytes -= r.body!.byteLength;
		}
		const own = o.on?.(kind, part, tries.get(id)!, r);
		if (own) return own;
		if (kind === "create") return { status: 200, text: "<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>" };
		if (kind === "part") { got.set(part, r.body!.byteLength); return { status: 200, text: "", headers: { [part % 2 ? "ETag" : "etag"]: `"e${part}"` } }; }
		if (kind === "complete") { s.done = new TextDecoder().decode(r.body); return { status: 200, text: "<?xml version=\"1.0\"?>\n  <CompleteMultipartUploadResult><ETag>x</ETag></CompleteMultipartUploadResult>" }; }
		if (kind === "head") return { status: 200, text: "", headers: { "Content-Length": String([...got.values()].reduce((a, b) => a + b, 0)) } };
		return { status: kind === "abort" ? 204 : 200, text: "" };
	};
	return Object.assign(s, { send, count: (k: string) => s.log.filter((x) => x.replace(/\d+$/, "") === k).length });
}
const why = (v: any) => v.state().problems.map((x: any) => x.why).join("\n");

test("pieces: every byte once, never more than 10,000", () => {
	const spans = (n: number) => planParts(n).map((p) => p.end - p.start);
	assert.deepEqual(spans(16 * MB), [8 * MB, 8 * MB]);
	assert.deepEqual(spans(16 * MB + 1), [8 * MB, 8 * MB, 1]);
	assert.deepEqual(spans(24 * MB), [8 * MB, 8 * MB, 8 * MB]);
	for (const n of [MAX_BYTES, 200 * 1024 ** 3]) {
		const ps = planParts(n);
		assert.ok(ps.length <= 10_000);
		ps.forEach((p, i) => assert.ok(p.number === i + 1 && p.start === (ps[i - 1]?.end ?? 0)));
		assert.equal(ps.at(-1)!.end, n);
	}
	assert.equal(headerOf({ "X-A": "1", ETAG: "e" }, "etag"), "e");
	assert.equal(headerOf(undefined, "etag"), "");
});

test("big file: pieces of 8MB, three at a time, ETags in order, size checked, then the note", async () => {
	const v = await setup();
	const s3 = fakeS3();
	// Read and not yet taken by S3: what is in memory, waiting for a signature included.
	let taken = 0, held = 0;
	const f = bigFile("영상.mp4", 50 * MB + 5, () => (held = Math.max(held, f.slices.length - taken)));
	v.state().ticks.add(() => taken++);
	assert.equal(await v.upload([f], { send: s3.send }), 1);
	assert.equal(f.slices.length, 7);
	assert.deepEqual(f.slices.at(-1), [48 * MB, 50 * MB + 5]);
	assert.equal(s3.most, 3);
	assert.equal(held, 3);
	assert.ok(s3.mostBytes <= 3 * PART_BYTES);
	assert.equal(s3.log[0], "create");
	assert.deepEqual(s3.log.slice(-2), ["complete", "head"]);
	assert.equal(s3.count("abort"), 0);
	assert.deepEqual([...s3.done.matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag>/g)].map((m) => [m[1], m[2]]), [1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), `&quot;e${n}&quot;`]));
	assert.equal(s3.reqs[0].headers["content-type"], "video/mp4");
	assert.equal(new Set(s3.reqs.map((r) => r.headers.authorization)).size, s3.reqs.length);
	for (const r of s3.reqs) assert.ok(new URL(r.url).pathname.startsWith("/private/projects/P-newsletter/"));
	assert.match(v.note()!, / · 50\.0MB\n$/);
	assert.doesNotMatch(v.note()!, /up-1|https:|X-Amz/);
});

test("16MB + 1 goes up in pieces; a phone sends one at a time; out-of-order answers keep their numbers", async () => {
	const v = await setup();
	const s3 = fakeS3();
	assert.equal(await v.upload([bigFile("a.mp4", ONE_SHOT_BYTES + 1)], { send: s3.send, parallel: () => 1 }), 1);
	assert.equal(s3.most, 1);
	assert.deepEqual(s3.log, ["create", "part1", "part2", "part3", "complete", "head"]);
	const slow = fakeS3({ hold: true });
	const run = v.upload([bigFile("b.mp4", 24 * MB)], { send: slow.send });
	await until(() => slow.held.length === 3);
	for (const go of slow.held.reverse()) { go(); await tick(); }
	assert.equal(await run, 1);
	assert.match(slow.done, /1<\/PartNumber><ETag>&quot;e1.*2<\/PartNumber><ETag>&quot;e2.*3<\/PartNumber><ETag>&quot;e3/);
});

test("progress: percent and which file, without a full redraw", async () => {
	const v = await setup();
	const st = v.state(), steps: string[] = [];
	let draws = 0;
	st.ticks.add(() => steps.push(st.step));
	st.listeners.add(() => { draws++; if (st.step) steps.push(st.step); });
	await v.upload([bigFile("영상.mp4", 80 * MB), file("a.pdf")], { send: fakeS3().send });
	assert.ok(steps.includes("영상.mp4 올리는 중… 40% (1/2)"), steps.join());
	assert.ok(steps.includes("영상.mp4 마무리하는 중… (1/2)"));
	assert.ok(steps.includes("a.pdf 올리는 중… (2/2)"));
	assert.ok(draws < 8, String(draws));
	assert.deepEqual([st.step, st.percent, st.canCancel], ["", null, false]);
});

test("a piece is tried again after a network error, 5xx, 429 and 400 RequestTimeout", async () => {
	const v = await setup();
	const waits: number[] = [];
	const s3 = fakeS3({ on: (k, n, t) => {
		if (k === "part" && n === 1 && t === 1) throw new Error("net::ERR https://secret");
		if (k === "part" && n === 1 && t <= 3) return { status: t === 2 ? 503 : 429, text: "" };
		return k === "part" && n === 2 && t === 1 ? { status: 400, text: "<Error><Code>RequestTimeout</Code></Error>" } : undefined;
	} });
	assert.equal(await v.upload([bigFile("a.mp4", 20 * MB)], { send: s3.send, wait: async (ms: number) => void waits.push(ms) }), 1);
	assert.equal(s3.log.filter((x) => x === "part1").length, 4);
	assert.deepEqual(waits.sort(), [1000, 1000, 2000, 4000]);
});

test("a piece that keeps failing: three more tries, abort, nothing in the note, the next file goes on", async () => {
	const v = await setup();
	const s3 = fakeS3({ on: (k, n) => { if (k === "part" && n === 2) throw new Error("net https://x?X-Amz-Signature=1"); } });
	assert.equal(await v.upload([bigFile("a.mp4", 20 * MB), file("b.pdf")], { send: s3.send }), 1);
	assert.equal(s3.log.filter((x) => x === "part2").length, 4);
	assert.equal(s3.count("abort"), 1);
	assert.equal(s3.count("complete"), 0);
	assert.match(why(v), /연결하지 못했어요/);
	assert.doesNotMatch(why(v), /https|X-Amz/);
	assert.deepEqual((await v.list()).map((m: Material) => m.name), ["b.pdf"]);
});

test("403 on a piece: no retry, abort, the rest is not tried", async () => {
	const v = await setup();
	const s3 = fakeS3({ on: (k) => (k === "part" ? denied : undefined) });
	assert.equal(await v.upload([bigFile("a.mp4", 80 * MB), file("b.pdf")], { send: s3.send }), 0);
	// the three pieces go at once, in any order
	assert.deepEqual([s3.log[0], ...s3.log.slice(1, -1).sort(), s3.log.at(-1)], ["create", "part1", "part2", "part3", "abort"]);
	assert.match(why(v), /403.*s3:PutObject/);
	assert.equal(v.note(), undefined);
	const first = fakeS3({ on: (k) => (k === "create" ? denied : undefined) });
	await v.upload([bigFile("a.mp4", 80 * MB)], { send: first.send });
	assert.deepEqual(first.log, ["create"]);
});

test("complete: an <Error> inside a 200 is a failure, a busy one is tried again", async () => {
	const v = await setup();
	const bad = fakeS3({ on: (k) => (k === "complete" ? { status: 200, text: "<?xml version='1.0'?>\n\n<Error><Code>InvalidPart</Code></Error>" } : undefined) });
	assert.equal(await v.upload([bigFile("a.mp4", 20 * MB)], { send: bad.send }), 0);
	assert.deepEqual([bad.count("complete"), bad.count("head"), bad.count("abort")], [1, 0, 1]);
	assert.match(why(v), /마무리하지 못했어요 \(InvalidPart\)/);
	assert.equal(v.note(), undefined);
	const busy = fakeS3({ on: (k, _n, t) => (k === "complete" && t === 1 ? { status: 200, text: "<Error><Code>InternalError</Code></Error>" } : undefined) });
	assert.equal(await v.upload([bigFile("a.mp4", 20 * MB)], { send: busy.send }), 1);
	// 답만 잃어버린 경우: 다시 물으면 업로드가 이미 끝나 있다. 크기를 보고 정한다.
	const lost = fakeS3({ on: (k, _n, t) => { if (k === "complete" && t === 1) throw new Error("reset"); return k === "complete" ? { status: 404, text: "<Error><Code>NoSuchUpload</Code></Error>" } : undefined; } });
	assert.equal(await v.upload([bigFile("b.mp4", 20 * MB)], { send: lost.send }), 1);
});

test("the size in S3 differs or cannot be seen: not in the note", async () => {
	for (const [answer, says] of [[{ status: 200, text: "", headers: { "content-length": "7" } }, /크기를 확인하지 못해서/], [{ status: 200, text: "" }, /크기를 확인하지 못해서/], [{ status: 403, text: "" }, /s3:GetObject/]] as const) {
		const v = await setup();
		assert.equal(await v.upload([bigFile("a.mp4", 20 * MB)], { send: fakeS3({ on: (k) => (k === "head" ? { ...answer } : undefined) }).send }), 0);
		assert.match(why(v), says);
		assert.equal(v.note(), undefined);
		assert.equal(v.state().pending.length, 0);
	}
});

test("cancel: ends at once, sends no new piece, aborts again after the last one lands, and stops what waits", async () => {
	const v = await setup();
	const s3 = fakeS3({ hold: true });
	const a = v.upload([bigFile("a.mp4", 80 * MB), file("b.pdf")], { send: s3.send });
	const waiting = v.upload([bigFile("c.mp4", 80 * MB)], { send: s3.send });
	await until(() => s3.held.length === 3);
	assert.equal(v.state().canCancel, true);
	api.cancelUploads(v.host, v.p.id);
	assert.deepEqual(await Promise.all([a, waiting]), [0, 0]);
	assert.equal(v.state().running, 0);
	assert.deepEqual(v.state().problems, [{ names: ["a.mp4", "b.pdf", "c.mp4"], why: api.CANCELLED }]);
	await until(() => s3.count("abort") === 1);
	s3.held.forEach((go) => go());
	await until(() => s3.count("abort") === 2);
	assert.deepEqual([s3.count("create"), s3.count("part"), s3.count("complete"), s3.count("put")], [1, 3, 0, 0]);
	assert.equal(v.note(), undefined);
	assert.equal(v.local.size, 0);
	// 취소한 뒤 새로 넣은 파일은 올라간다.
	assert.equal(await v.upload([file("d.pdf")]), 1);
});

test("cancel while starting, between tries, or with no permission to abort still just ends", async () => {
	const v = await setup();
	let answer!: () => void;
	const s3 = fakeS3();
	const run = v.upload([bigFile("a.mp4", 20 * MB)], { send: async (r: Req) => { if (r.method === "POST") await new Promise<void>((ok) => (answer = ok)); return s3.send(r); } });
	await until(() => !!answer);
	api.cancelUploads(v.host, v.p.id);
	assert.equal(await run, 0);
	answer();
	await until(() => s3.count("abort") === 2);
	assert.equal(s3.count("part"), 0);

	const down = fakeS3({ on: (k) => (k === "part" ? { status: 503, text: "" } : k === "abort" ? denied : undefined) });
	let slept = false;
	const run2 = v.upload([bigFile("b.mp4", 20 * MB)], { send: down.send, wait: () => { slept = true; return new Promise(() => {}); } });
	await until(() => slept);
	api.cancelUploads(v.host, v.p.id);
	assert.equal(await run2, 0);
	assert.equal(why(v), api.CANCELLED);
	await until(() => down.count("abort") >= 1);
	assert.equal(v.note(), undefined);
});

test("a small file cancelled in the air is not in the note", async () => {
	const v = await setup();
	let go!: () => void;
	const run = v.upload([file("a.pdf")], { send: () => new Promise((ok) => (go = () => ok({ status: 200, text: "" }))) });
	await until(() => !!go);
	api.cancelUploads(v.host, v.p.id);
	assert.equal(await run, 0);
	go();
	await tick();
	assert.equal(v.note(), undefined);
});

test("the plugin unloads: uploads stop; one already put together waits for 다시 적기", async () => {
	const v = await setup();
	const s3 = fakeS3({ hold: true });
	const run = v.upload([bigFile("a.mp4", 80 * MB)], { send: s3.send });
	await until(() => s3.held.length === 3);
	api.stopUploads(v.host.app);
	assert.equal(await run, 0);
	await until(() => s3.count("abort") === 1);
	assert.equal(v.note(), undefined);
	const w = await setup();
	const last = fakeS3({ on: (k) => { if (k === "complete") api.stopUploads(w.host.app); } });
	assert.equal(await w.upload([bigFile("b.mp4", 20 * MB)], { send: last.send }), 0);
	assert.equal(w.note(), undefined);
	assert.deepEqual(w.state().pending.map((m: Material) => m.name), ["b.mp4"]);
});

test("the local file changes or cannot be read on the way: abort, plain reason", async () => {
	const v = await setup();
	for (const read of [async () => new ArrayBuffer(3), async () => { throw new Error("NotReadableError /Users/x"); }]) {
		const s3 = fakeS3();
		assert.equal(await v.upload([{ name: "a.mp4", size: 20 * MB, slice: () => ({ arrayBuffer: read }) }], { send: s3.send }), 0);
		assert.deepEqual(s3.log, ["create", "abort"]);
		assert.match(why(v), /파일을 읽지 못했어요/);
	}
});

test("a big file is up but the note fails: 다시 적기 writes it without a new upload", async () => {
	const v = await setup();
	const s3 = fakeS3();
	v.hooks.beforeWrite = () => { throw new Error("disk"); };
	assert.equal(await v.upload([bigFile("a.mp4", 20 * MB)], { send: s3.send }), 0);
	assert.doesNotMatch(JSON.stringify([...v.local]), /up-1|X-Amz|https:/);
	const sent = s3.log.length;
	v.hooks.beforeWrite = undefined;
	assert.equal(await api.retryPending(v.host, v.o, { ...v.deps, send: s3.send }), true);
	assert.equal(s3.log.length, sent);
	assert.match(v.note()!, /a\.mp4\].* · 20\.0MB/);
});
