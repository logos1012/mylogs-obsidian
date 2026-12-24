import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addMaterials, dispositionFor, dropMaterial, expiresFor, formatMaterial, type Material, MATERIALS_PREFIX, materialKey, MAX_BYTES, newMaterial, newMaterialsNote, parseMaterial, readMaterials, sizeLabel } from "../src/projects/materials.ts";
import { mimeOf, presignGet, putPrivate } from "../src/studio/s3.ts";

// Real actions and parsers; only the vault storage, the network and the browser are simulated.

const temp = mkdtempSync(join(tmpdir(), "mylogs-materials-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
const stub = `export class Modal{};export class SuggestModal{};export const moment=Object.assign((d)=>({format:()=>'',isoWeek:()=>1}),{});export function setIcon(){};export function setTooltip(){};export const Platform={isMobile:false};export const requestUrl=async()=>{throw new Error("no network in tests")};export class App{};export class PluginSettingTab{};export class Setting{};export class Notice{};export class TFile{constructor(path){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\\.md$/,'')}};export class TFolder{constructor(path){this.path=path;this.name=path.split('/').pop();this.children=[]}};export const normalizePath=p=>p.replace(/\\\\/g,'/').replace(/\\/+/g,'/').replace(/^\\/|\\/$/g,'');`;
const result = await build({ stdin: { contents: `export * from './src/projects/materials-actions.ts';export {readProject,exclusive} from './src/pinboard/create-actions.ts';export {DEFAULT_SETTINGS} from './src/settings.ts';export {TFile,TFolder} from 'obsidian';`, resolveDir: resolve(import.meta.dirname, "..") }, bundle: true, format: "cjs", platform: "node", write: false, plugins: [{ name: "mock-obsidian", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" })); b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: stub, loader: "js" })); } }] });
writeFileSync(join(temp, "actions.cjs"), result.outputFiles[0].text);
const api = createRequire(import.meta.url)(join(temp, "actions.cjs"));

const NOW = new Date(2026, 11, 24, 10, 15, 30);
const make = (name: string, o: Partial<{ projectId: string; size: number; random: string }> = {}): Material => newMaterial({ projectId: "P-newsletter", name, size: 3_355_443, bucket: "test-bucket", now: NOW, random: "a1b2c3", ...o });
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
			const key = materialKey(id, name, NOW, "a1b2c3");
			assert.ok(key.startsWith(MATERIALS_PREFIX), key);
			assert.equal(key.split("/").length, 4, key);
			assert.ok(!key.split("/").some((s) => s === "" || s === "." || s === ".."), key);
		}
	}
	for (const id of ["", "..", "/", "../.."]) assert.throws(() => materialKey(id, "a.pdf", NOW, "a1b2c3"), /프로젝트 id/);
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
	assert.equal(dropMaterial(added, formatMaterial(m), DAY), mine.replace("2026-12-01", DAY));
	assert.equal(dropMaterial(added, formatMaterial(m) + " 바뀜", DAY), null);
	assert.equal(dropMaterial(added, "끝", DAY), null);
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
	assert.deepEqual([1, 2048, 1024 * 1024, 3_355_443].map(sizeLabel), ["1KB", "2KB", "1.0MB", "3.2MB"]);
});

const CONFIG = { bucket: "test-bucket", region: "ap-northeast-2", prefix: "artifacts/studio", accessKeyId: "AK", secretAccessKey: "SK" };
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
	return { host, p, path, data, put, local, hooks, deps, sent, opened, reply: (f: typeof answer) => { answer = f; }, state: () => api.materialsState(host, p.id), upload: (files: any[], d = {}) => api.uploadMaterials(host, p, files, { ...deps, ...d }), note: () => data.get(NOTE) };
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
	const list = await api.loadMaterials(v.host, v.p);
	assert.deepEqual(list.map((m: Material) => m.name), ["견적.hwp", "제안서 (최종).pdf", "제안서 (최종).pdf"]);
	assert.match(v.note()!, /^---\ntype: project-materials\nproject: P-newsletter\n/);
	assert.doesNotMatch(v.note()!, /X-Amz|https:/);
	assert.equal(v.local.size, 0);
	assert.equal(v.data.size, 2);
});

test("16MB is the limit: larger files are not read, sent or saved in the vault", async () => {
	const v = await setup();
	const big = { name: "big.mov", size: MAX_BYTES + 1, arrayBuffer: () => assert.fail("must not read") };
	assert.equal(await v.upload([big, file("딱 맞음.zip", MAX_BYTES)]), 1);
	assert.equal(v.sent.length, 1);
	assert.deepEqual(v.state().problems.map((x: any) => x.names), [["big.mov"]]);
	assert.match(v.state().problems[0].why, /큰 파일은 다음 버전에서 지원/);
});

test("one failed file does not undo the others", async () => {
	const v = await setup();
	v.reply((r) => (r.url.includes("-b.") ? { status: 503, text: "" } : { status: 200, text: "" }));
	const folderDrop = { name: "폴더", size: 96, arrayBuffer: async () => { throw new Error("NotFoundError"); } };
	assert.equal(await v.upload([file("a.pdf"), file("b.pdf"), folderDrop, file("빈.txt", 0), file("c.pdf")]), 2);
	assert.deepEqual((await api.loadMaterials(v.host, v.p)).map((m: Material) => m.name), ["c.pdf", "a.pdf"]);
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
	assert.equal(await api.retryPending(v.host, v.p, v.deps), false);
	// 앱을 껐다 켜도 남는다: 새 app 객체, 같은 기기 저장소.
	const again = { ...v.host, app: { ...v.host.app } };
	assert.equal(api.materialsState(again, v.p.id).pending.length, 2);
	assert.doesNotMatch(JSON.stringify([...v.local]), /X-Amz|https:/);
	v.hooks.beforeWrite = undefined;
	assert.equal(await api.retryPending(again, v.p, v.deps), true);
	assert.equal(v.sent.length, 2);
	assert.equal((await api.loadMaterials(v.host, v.p)).length, 2);
	assert.equal(v.local.size, 0);
	// 앞 화면의 상태로 한 번 더 눌러도 두 번 적지 않는다.
	assert.equal(await api.retryPending(v.host, v.p, v.deps), true);
	assert.equal((await api.loadMaterials(v.host, v.p)).length, 2);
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
	assert.equal((await api.loadMaterials(v.host, v.p)).length, 2);
	assert.equal(v.state().running, 0);
});

test("목록에서 빼기: the line only, never S3; refused when the line changed", async () => {
	const v = await setup();
	await v.upload([file("a.pdf"), file("b.pdf")]);
	const [b, a] = await api.loadMaterials(v.host, v.p);
	const sent = v.sent.length;
	await api.removeMaterial(v.host, v.p, b, v.deps);
	assert.deepEqual((await api.loadMaterials(v.host, v.p)).map((m: Material) => m.name), ["a.pdf"]);
	assert.equal(v.sent.length, sent);
	v.data.set(NOTE, v.note()!.replace(a.raw, `${a.raw} 새 메모`));
	const now = v.note();
	await assert.rejects(api.removeMaterial(v.host, v.p, a, v.deps), /바뀌었어요/);
	assert.equal(v.note(), now);
});

test("보관된 프로젝트: reads and opens, never writes or uploads", async () => {
	const v = await setup({ folder: "10 Archive Box/Projects/회사/뉴스레터 창간" });
	assert.equal(v.p.archived, true);
	v.put(`${v.p.folder}/99 작업실/10 자료/참고자료.md`, formatMaterial(make("a.pdf")) + "\n");
	const [m] = await api.loadMaterials(v.host, v.p);
	assert.equal(await v.upload([file("b.pdf")]), 0);
	assert.match(v.state().problems[0].why, /보관된/);
	await assert.rejects(api.removeMaterial(v.host, v.p, m, v.deps), /보관된/);
	assert.equal(v.sent.length, 0);
	await api.openMaterial(v.host, m, v.deps);
	assert.equal(v.opened.length, 1);
});

test("개인 프로젝트에는 올리지 않는다", async () => {
	const v = await setup({ folder: "05 Project Folders/개인/뉴스레터 창간", scope: "개인" });
	assert.equal(await v.upload([file("a.pdf")]), 0);
	assert.equal(v.sent.length, 0);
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
