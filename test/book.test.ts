import { test } from "node:test";
import assert from "node:assert/strict";
import { branchesToMarkdown, chapterOf, figureLine, findManuscripts, mergeText, parseBlocks, parseFigure, slotLabel } from "../src/book/model.ts";
import { MAX_PHOTO_BYTES, parseS3Link, PhotoCache, PhotoError, photoKey, photoProblem, storePhoto, withoutSignedAddress } from "../src/book/photos.ts";
import { PrivateImages } from "../src/studio/private-images.ts";
import { MemoryBox } from "./support/memory-box.ts";
import { piecesOf, spreadOf, spreadPages } from "../src/book/pages.ts";
import { fontFaces, pickKoPub } from "../src/book/style.ts";
import { parseMindmap } from "../src/mindmap/model.ts";
import type { S3Config } from "../src/studio/s3.ts";

const conf: S3Config = { bucket: "test-bucket", region: "ap-northeast-2", prefix: "artifacts/public", accessKeyId: "AKIDTEST", secretAccessKey: "secret" };
const photo = (name = "화분 사진.png", size = 3, type = "image/png") => ({ name, type, size, arrayBuffer: async () => new ArrayBuffer(size) });

test("원고 폴더: 번호 붙은 글 세 개 이상, 최근 것이 먼저, 99 폴더는 빼기", () => {
	const f = (path: string, mtime = 1) => ({ path, mtime });
	const three = (dir: string, t: number) => ["00 처음", "01 둘째", "10 끝"].map((n) => f(`${dir}/${n}.md`, t));
	const got = findManuscripts([...three("일/책/옛 글", 1), ...three("일/책/초안/새 글", 5), ...three("일/책/99 작업실/판", 9), f("일/책/메모/01 하나.md"), ...three("일/책 둘/글", 9)], "일/책");
	assert.deepEqual(got.map((m) => m.name), ["새 글", "옛 글"]);
	assert.deepEqual(got[0].chapters.map((c) => c.split("/").pop()), ["00 처음.md", "01 둘째.md", "10 끝.md"]);
});

test("메모와 주석은 글자 수와 책에서 빠진다", () => {
	const text = "---\npart: 하나\ntarget_chars: 100\n---\n\n# 제목\n\n> [!info]- 쓰기 메모\n> 숨길 말\n\n<!-- 여기부터 -->\n\n본문 글\n";
	const c = chapterOf("a/01 제목.md", text);
	assert.equal(c.title, "제목");
	assert.equal(c.target, 100);
	assert.equal(c.memos, 1);
	assert.equal(c.chars, "본문 글".length);
	const html = piecesOf(text, c.part).map((p) => p.html).join("");
	assert.ok(!html.includes("숨길 말") && !html.includes("여기부터"));
	assert.ok(html.includes("본문 글"));
	assert.equal(parseBlocks(text.split("\n")).filter((b) => b.kind === "memo").length, 1);
});

test("그림 줄: 폭과 설명이 왕복하고, 빈 그림 칸을 알아본다", () => {
	const line = figureLine({ form: "md", target: "s3://test-bucket/private/projects/a/book/x.png", caption: "잎 [하나]|둘", width: 60 });
	const f = parseFigure(line)!;
	assert.equal(f.width, 60);
	assert.equal(f.target, "s3://test-bucket/private/projects/a/book/x.png");
	assert.equal(figureLine(f), line);
	assert.equal(slotLabel("[그림: 물 주는 때]"), "물 주는 때");
	assert.equal(slotLabel("본문 속 [그림: 하나] 글"), null);
});

test("밖에서 바뀐 글: 다른 줄이면 합치고 같은 줄이면 멈춘다", () => {
	assert.equal(mergeText("가\n나\n다", "가1\n나\n다", "가\n나\n다1"), "가1\n나\n다1");
	assert.equal(mergeText("가\n나\n다", "가1\n나\n다", "가2\n나\n다"), null);
	assert.equal(mergeText("가\n나", "가\n나", "가\n나2"), "가\n나2");
});

test("마인드맵 가지는 소제목과 목록이 된다", () => {
	const map = parseMindmap("---\ntype: mindmap\n---\n\n# 뿌리\n\n- 하나\n\t- 가\n\t\t- 가의 아래\n\t- 나\n- 둘\n");
	assert.equal(branchesToMarkdown(map.root.children), "## 하나\n\n- 가\n\t- 가의 아래\n- 나\n\n- 둘");
	assert.equal(branchesToMarkdown([]), "");
});

test("사진 키: 비공개 폴더 아래, 어떤 id로도 벗어나지 않는다", () => {
	const at = new Date("2026-01-14T05:12:30Z");
	assert.equal(photoKey("P-1", "내 사진 (1).PNG", at, "abcd1234"), "private/projects/P-1/book/20260114-141230-abcd1234-내-사진-1.png");
	assert.match(photoKey("P-1", "a.png"), /^private\/projects\/P-1\/book\/\d{8}-\d{6}-[0-9a-f]{4,}-a\.png$/);
	for (const id of ["../../artifacts", "a/../../b", "/etc", "..\\x", "a/b"]) {
		const k = photoKey(id, "../../x/..png", at, "abcd");
		assert.ok(k.startsWith("private/projects/") && !k.includes("..") && k.split("/").length === 5, k);
	}
	for (const id of ["", "..", "/", "../.."]) assert.throws(() => photoKey(id, "a.png"), PhotoError);
});

test("사진 올리기: 설정의 공개 폴더를 쓰지 않고 s3:// 링크만 돌려준다", async () => {
	const sent: string[] = [];
	const link = await storePhoto(conf, async (r) => (sent.push(`${r.method} ${r.url}`), { status: 200, text: "" }) as never, "P-1", photo());
	assert.match(link, /^s3:\/\/test-bucket\/private\/projects\/P-1\/book\/[^?]+\.png$/);
	assert.equal(sent.length, 1);
	assert.ok(sent[0].startsWith("PUT ") && !sent[0].includes("artifacts"));
});

test("사진 올리기 실패: 짧은 까닭만, 주소와 키는 없이", async () => {
	const refuse = async () => ({ status: 403, text: "<Error>AKIDTEST https://test-bucket.s3.amazonaws.com/?X-Amz-Signature=1</Error>" }) as never;
	const quiet = (e: Error) => e instanceof PhotoError && !/https?:|X-Amz|AKID|private\//.test(e.message);
	await assert.rejects(storePhoto(conf, refuse, "P-1", photo()), quiet);
	await assert.rejects(storePhoto(conf, async () => { throw new Error("https://x/?X-Amz-Signature=1"); }, "P-1", photo()), quiet);
	let called = 0;
	const count = async () => (called++, { status: 200, text: "" }) as never;
	await assert.rejects(storePhoto({ ...conf, accessKeyId: "" }, count, "P-1", photo()), PhotoError);
	await assert.rejects(storePhoto(conf, count, "P-1", photo("a.png", MAX_PHOTO_BYTES + 1)), PhotoError);
	await assert.rejects(storePhoto(conf, count, "P-1", photo("a.pdf", 3, "application/pdf")), PhotoError);
	assert.equal(called, 0);
	assert.equal(photoProblem({ name: "a.png", type: "image/png", size: MAX_PHOTO_BYTES }), null);
});

test("사진 보기: 한 번만 받고, 실패는 기억하지 않고, 화면에는 blob 주소만", async () => {
	const urls: string[] = [];
	let status = 403;
	const cache = new PhotoCache(new PrivateImages({ config: () => conf, fetch: async (u) => (urls.push(u), { status, body: new ArrayBuffer(4) }), send: async () => ({ status: 500, text: "" }), store: new MemoryBox() }));
	const link = "s3://test-bucket/private/projects/P-1/book/a.png";
	await assert.rejects(cache.get(link), (e: Error) => !/https?:|X-Amz/.test(e.message));
	await new Promise((r) => setTimeout(r));
	status = 200;
	const [a, b] = await Promise.all([cache.get(link), cache.get(link)]);
	assert.equal(a, b);
	assert.equal(urls.length, 2);
	assert.ok(urls[1].includes("X-Amz-Expires=3600"));
	assert.ok(a.url.startsWith("blob:"));
	cache.clear();
});

test("책 사진: 한 번 본 사진은 화면을 다시 열어도, 연결과 키가 없어도 보인다", async () => {
	const link = "s3://test-bucket/private/projects/P-1/book/a.png";
	const store = new MemoryBox();
	const open = (c: typeof conf, up: boolean) => new PhotoCache(new PrivateImages({ config: () => c, fetch: async () => { if (!up) throw new Error("offline"); return { status: 200, body: new ArrayBuffer(4) }; }, send: async () => ({ status: 500, text: "" }), store }));
	await open(conf, true).get(link);
	assert.equal((await open({ ...conf, accessKeyId: "" }, false).get(link)).blob.size, 4);
	// a picture never seen still fails, so the PDF stops as before
	await assert.rejects(open(conf, false).get(link.replace("a.png", "b.png")), PhotoError);
});

test("붙여넣은 임시 주소는 s3:// 링크로 바뀌어 원고에 남지 않는다", () => {
	const out = withoutSignedAddress("앞 ![잎](https://test-bucket.s3.ap-northeast-2.amazonaws.com/private/projects/P-1/book/%EC%9E%8E.png?X-Amz-Algorithm=A&X-Amz-Signature=b) 뒤");
	assert.equal(out, "앞 ![잎](s3://test-bucket/private/projects/P-1/book/잎.png) 뒤");
	assert.deepEqual(parseS3Link("s3://test-bucket/a/b.png"), { bucket: "test-bucket", key: "a/b.png" });
	assert.equal(withoutSignedAddress("https://example.com/a.png?x=1"), "https://example.com/a.png?x=1");
});

test("펼침: 1쪽은 오른쪽에 혼자", () => {
	assert.deepEqual([1, 2, 3, 4].map(spreadOf), [0, 1, 1, 2]);
	assert.deepEqual(spreadPages(0, 4), [null, 1]);
	assert.deepEqual(spreadPages(1, 4), [2, 3]);
	assert.deepEqual(spreadPages(2, 4), [4, null]);
});

test("서체: 설치된 KoPub 이름을 찾아 local()로만 쓴다", () => {
	const f = (family: string, style: string) => ({ family, style, fullName: `${family} ${style}`, postscriptName: `${family.replace(/ /g, "")}-${style}` });
	const got = pickKoPub([f("Other Batang", "Light"), f("KoPubWorld Batang", "Light"), f("KoPubWorld Batang", "Bold"), f("KoPubWorld Dotum", "Medium"), f("KoPubWorld Dotum", "Bold")])!;
	assert.equal(got.batang.regular, "KoPubWorldBatang-Light");
	assert.equal(got.dotum.bold, "KoPubWorldDotum-Bold");
	assert.ok(fontFaces(got).includes("KoPubWorldBatang-Light") && !fontFaces(got).includes("url("));
	assert.equal(pickKoPub([f("Other Batang", "Light")]), null);
});
