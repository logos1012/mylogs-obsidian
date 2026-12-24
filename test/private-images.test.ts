import assert from "node:assert/strict";
import { test } from "node:test";
import { attachmentsOf, firstImageOf, insertEmbed, parseEntry, previewOf } from "../src/diary/model.ts";
import { diaryPhotoKey, isPhoto, privatePhotosOf, takeDiaryPhoto } from "../src/diary/photos.ts";
import { ImageScope, MAX_PHOTO_BYTES, ownLink, PhotoError, PrivateImages } from "../src/studio/private-images.ts";
import type { S3Config } from "../src/studio/s3.ts";
import { MemoryBox } from "./support/memory-box.ts";

const conf: S3Config = { bucket: "test-bucket", region: "ap-northeast-2", prefix: "artifacts/studio", accessKeyId: "AKIDTEST", secretAccessKey: "secret" };
const L = (n: string) => `s3://test-bucket/private/projects/diary/2026/${n}.jpg`;
const file = (name = "비밀 여행.jpg", type = "image/jpeg", size = 4) => new File([new Uint8Array(size)], name, { type });
const linkIn = (embed: string) => /\((.+)\)$/.exec(embed)![1];

/** One device: a box that outlives the app, an S3 that can be off, a clock. */
function device(o: { box?: MemoryBox; limit?: number } = {}) {
	const d = {
		box: o.box ?? new MemoryBox(),
		conf,
		status: 200 as number | "offline",
		puts: [] as string[],
		gets: [] as string[],
		now: Date.parse("2026-01-14T05:12:30Z"),
		open: () =>
			new PrivateImages({
				config: () => d.conf,
				store: d.box,
				limit: o.limit,
				now: () => new Date(d.now),
				fetch: async (url) => {
					d.gets.push(url);
					if (d.status === "offline") throw new Error(`net::ERR ${url}`);
					return { status: d.status, body: new ArrayBuffer(10) };
				},
				send: async (r) => {
					d.puts.push(`${r.method} ${r.url}`);
					if (d.status === "offline") throw new Error(`net::ERR ${r.url}`);
					return { status: d.status, text: "<Error><Code>X</Code>https://a/?X-Amz-Signature=1</Error>" };
				},
			}),
	};
	return d;
}

test("일기 사진 키: private/projects/diary/ 안에만, 제목·파일 이름 없이, 서울 시각으로", () => {
	assert.equal(diaryPhotoKey("jpg", new Date("2026-12-31T15:00:01Z"), "a1b2c3d4"), "private/projects/diary/2027/20270101-000001-a1b2c3d4.jpg");
	for (const ext of ["png", "../../x", "", "exe", "j/p"]) assert.match(diaryPhotoKey(ext), /^private\/projects\/diary\/\d{4}\/\d{8}-\d{6}-[0-9a-f]{6,}\.png$/);
	assert.notEqual(diaryPhotoKey("png"), diaryPhotoKey("png"));
});

test("넣기: 링크만 남고, 설정의 공개 폴더가 아니라 비공개 폴더로 올라간다", async () => {
	const d = device();
	const images = d.open();
	const embed = await takeDiaryPhoto(images, d.conf, file());
	assert.match(embed, /^!\[사진\]\(s3:\/\/test-bucket\/private\/projects\/diary\/\d{4}\/\d{8}-\d{6}-[0-9a-f]{8}\.jpg\)$/);
	assert.equal(d.puts.length, 0);
	assert.deepEqual([...images.state.pending], [linkIn(embed)]);
	await images.upload();
	assert.equal(d.puts.length, 1);
	assert.ok(d.puts[0].startsWith("PUT https://test-bucket.s3.ap-northeast-2.amazonaws.com/private/projects/diary/"));
	assert.ok(!d.puts[0].includes("artifacts") && !decodeURIComponent(d.puts[0]).includes("여행"));
	assert.equal(images.state.pending.size, 0);
	assert.equal(images.state.problem, "");
	// shown from the box, not read back from S3
	assert.equal((await images.load(linkIn(embed))).type, "image/jpeg");
	assert.equal(d.gets.length, 0);
});

test("비공개 폴더 밖으로는 보관도 올리기도 하지 않는다", async () => {
	const d = device();
	for (const key of ["artifacts/studio/a.jpg", "private/other/a.jpg", "private/projects/../a.jpg", "private/projects/"]) await assert.rejects(d.open().add(`s3://test-bucket/${key}`, new ArrayBuffer(1), "image/jpeg"), PhotoError);
	assert.equal(d.box.items.size + d.puts.length, 0);
});

test("연결 없이 넣기 → 바로 보임 → 앱을 다시 열어도 남음 → 연결되면 올라감", async () => {
	const d = device();
	d.status = "offline";
	const first = d.open();
	const link = linkIn(await takeDiaryPhoto(first, d.conf, file()));
	await first.upload();
	assert.equal(first.state.pending.size, 1);
	assert.ok(first.state.problem && !/https?:|X-Amz|private\//.test(first.state.problem));
	assert.equal((await first.load(link)).size, 4);

	const again = d.open();
	await again.upload();
	assert.deepEqual([...again.state.pending], [link]);
	assert.equal((await again.load(link)).size, 4);
	d.status = 200;
	await again.upload();
	assert.equal(again.state.pending.size, 0);
	assert.equal(d.box.items.get(link)!.info.pending, false);
	const n = d.puts.length;
	await again.upload();
	assert.equal(d.puts.length, n);
});

test("S3가 거절하면 까닭만 알리고 사진은 남긴다. 나머지는 계속 올린다", async () => {
	const d = device();
	const images = d.open();
	d.status = 403;
	await takeDiaryPhoto(images, d.conf, file());
	await takeDiaryPhoto(images, d.conf, file());
	await images.upload();
	assert.equal(d.puts.length, 2);
	assert.equal(images.state.pending.size, 2);
	assert.match(images.state.problem, /403/);
	assert.ok(!/https?:|X-Amz|AKID/.test(images.state.problem));
});

test("S3 설정: 키가 없으면 보관하고 무엇이 필요한지, 버킷이 없으면 넣지 않고 알린다", async () => {
	const d = device();
	const images = d.open();
	d.conf = { ...conf, accessKeyId: "", secretAccessKey: "" };
	await takeDiaryPhoto(images, d.conf, file());
	await images.upload();
	assert.equal(d.puts.length, 0);
	assert.match(images.state.problem, /AWS 액세스 키 ID, AWS 시크릿 키/);
	d.conf = conf;
	await images.upload();
	assert.equal(images.state.pending.size, 0);
	await assert.rejects(takeDiaryPhoto(images, { ...conf, bucket: "" }, file()), (e: Error) => e instanceof PhotoError && /S3 버킷/.test(e.message));
	assert.equal(d.box.items.size, 1);
});

test("올리는 동안 또 넣은 사진도 같은 차례에 올라간다 (두 번 올리지 않는다)", async () => {
	const d = device();
	const images = d.open();
	await takeDiaryPhoto(images, d.conf, file());
	const run = images.upload();
	await takeDiaryPhoto(images, d.conf, file());
	await Promise.all([run, images.upload()]);
	assert.equal(images.state.pending.size, 0);
	assert.equal(new Set(d.puts).size, 2);
	assert.equal(d.puts.length, 2);
});

test("보관함을 못 쓰는 기기: 바로 올리고, 그것도 안 되면 넣지 않는다", async () => {
	const d = device();
	d.box.full = true;
	const images = d.open();
	await takeDiaryPhoto(images, d.conf, file());
	assert.equal(d.puts.length, 1);
	d.status = "offline";
	await assert.rejects(takeDiaryPhoto(images, d.conf, file()), PhotoError);
	// still shown when it can't be kept
	d.status = 200;
	assert.equal((await images.load(L("a"))).size, 10);
});

test("보관함 상한: 오래 안 본 것부터 지우고, 안 올라간 사진은 지우지 않는다", async () => {
	const d = device({ limit: 35 });
	const images = d.open();
	d.status = "offline";
	await images.add(L("wait"), new ArrayBuffer(10), "image/jpeg");
	await images.upload();
	d.status = 200;
	for (const n of ["a", "b"]) (d.now += 3600_000), await images.load(L(n));
	d.now += 3600_000;
	await images.load(L("a")); // looked at again: b is now the oldest
	await new Promise((r) => setTimeout(r));
	d.now += 3600_000;
	await images.load(L("c"));
	assert.deepEqual([...d.box.items.keys()].sort(), [L("a"), L("c"), L("wait")]);
	// a waiting picture larger than the whole limit stays too
	await images.add(L("big"), new ArrayBuffer(100), "image/jpeg");
	assert.deepEqual([...d.box.items.keys()].sort(), [L("big"), L("wait")]);
});

test("보기: 오프라인에서도 보이고, 지워진 뒤에는 새로 서명한 주소로 다시 받는다", async () => {
	const d = device();
	const images = d.open();
	await Promise.all([images.load(L("a")), images.load(L("a"))]);
	assert.equal(d.gets.length, 1);
	d.status = "offline";
	d.now += 30 * 86400_000; // long after the address expired
	assert.equal((await d.open().load(L("a"))).size, 10);
	assert.equal(d.gets.length, 1);
	await d.box.drop(L("a"));
	await assert.rejects(images.load(L("a")), (e: Error) => e instanceof PhotoError && !/https?:|X-Amz|private\//.test(e.message));
	d.status = 200;
	await images.load(L("a"));
	const day = (u: string) => new URL(u).searchParams.get("X-Amz-Date");
	assert.equal(day(d.gets[0]), "20260114T051230Z");
	assert.equal(day(d.gets.at(-1)!), "20260213T051230Z");
});

test("화면: 닫으면 blob 주소를 모두 거둔다 (받는 중이던 것도)", async () => {
	const d = device();
	const real = URL.revokeObjectURL;
	const gone: string[] = [];
	URL.revokeObjectURL = (u) => void gone.push(u);
	try {
		const scope = new ImageScope(d.open());
		const a = await scope.get(L("a"));
		assert.equal(scope.peek(L("a")), a.url);
		const late = scope.get(L("b"));
		scope.clear();
		const b = await late;
		await new Promise((r) => setTimeout(r));
		assert.deepEqual(gone.sort(), [a.url, b.url].sort());
		assert.equal(scope.peek(L("b")), "");
	} finally {
		URL.revokeObjectURL = real;
	}
});

test("다룰 링크: 설정된 버킷의 private/projects/ 만", () => {
	assert.equal(ownLink(L("a"), "test-bucket"), L("a"));
	assert.equal(ownLink("s3://test-bucket/private/projects/P-1/book/%EC%9E%8E.png", "test-bucket"), "s3://test-bucket/private/projects/P-1/book/잎.png");
	for (const no of ["s3://other-bucket/private/projects/a.jpg", "s3://test-bucket/artifacts/a.jpg", "s3://test-bucket/private/a.jpg", "s3://test-bucket/private/projects/../../a.jpg", "https://test-bucket.s3.amazonaws.com/private/projects/a.jpg", "09 Diary/a.jpg"]) assert.equal(ownLink(no, "test-bucket"), "", no);
	assert.equal(ownLink(L("a"), ""), "");
});

test("링크 왕복: 넣은 줄을 다시 읽어 사진 목록·썸네일에 쓰고, 옛 볼트 사진도 그대로 읽는다", () => {
	const old = "09 Diary/99 작업실/첨부/2026-01/2026-01-09 2210 01.jpg";
	const r = insertEmbed("# 제목\n\n글", 8, `![사진|300](${L("a")})`);
	assert.equal(r.text, `# 제목\n\n글\n![사진|300](${L("a")})`);
	assert.deepEqual(privatePhotosOf(`${r.text}\n![[${old}|200]]\n![](${L("a")})\n![](${L("b")})`, "test-bucket"), [L("a"), L("b")]);
	assert.equal(firstImageOf(r.text), L("a"));
	assert.equal(previewOf(r.text), "글");
	const e = parseEntry(`${r.text}\n![[${old}]]\n`, "09 Diary/2026/2026-01/2026-01-09 2210.md")!;
	// deleting an entry trashes vault files only
	assert.deepEqual(attachmentsOf("09 Diary", e, ["2026-01-09 2210 01.jpg"]), [old]);
	assert.equal(firstImageOf(`![[${old}]]\n${r.text}`), old);
});

test("넣을 수 있는 사진: 16MB까지, HEIC는 읽을 수 있는 기기에서 JPEG로", async () => {
	const d = device();
	const images = d.open();
	await takeDiaryPhoto(images, conf, file("a.png", "image/png", MAX_PHOTO_BYTES));
	await assert.rejects(takeDiaryPhoto(images, conf, file("a.png", "image/png", MAX_PHOTO_BYTES + 1)), /16MB/);
	await assert.rejects(takeDiaryPhoto(images, conf, file("a.png", "image/png", 0)), PhotoError);
	const heic = file("IMG_1.HEIC", "image/heic");
	assert.match(await takeDiaryPhoto(images, conf, heic, async () => new ArrayBuffer(8)), /\.jpg\)$/);
	assert.match(await takeDiaryPhoto(images, conf, heic, async () => null), /\.heic\)$/);
	assert.ok(isPhoto(file("a.heic", "")) && isPhoto(file("image", "image/png")) && !isPhoto(file("a.pdf", "application/pdf")) && !isPhoto(file("a.txt", "")));
	assert.match(await takeDiaryPhoto(images, conf, file("그림", "image/svg+xml")), /\.svg\)$/);
});
