/**
 * 책 사진 — private S3 objects. The manuscript only ever holds `s3://버킷/키`.
 *
 * To show one, the plugin signs a short GET address on this device, reads the bytes at once and
 * hands out a `blob:` address kept in memory. The signed address never reaches the page, the
 * manuscript, a log or an error message, and a picture is read once per open screen.
 */

import { isS3Ready, mimeOf, presignGet, putObject, type S3Config, type Send } from "../studio/s3.ts";

export const MAX_PHOTO_BYTES = 16 * 1024 * 1024;
export const PHOTO_EXT = /\.(png|jpe?g|gif|webp)$/i;
const EXPIRES = 3600;

/** What the writer reads when something fails (no address, no key, no S3 message). */
export class PhotoError extends Error {}

const clean = (s: string) =>
	s
		.normalize("NFC")
		.replace(/[^\p{L}\p{N}_-]+/gu, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");

const token = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** `private/projects/{id}/book/20260114-141230-a1b2c3d4-이름.png`. The studio's (public) upload prefix is never used. */
export function photoKey(projectId: string, name: string, now = new Date(), rand = token()): string {
	const id = clean(projectId);
	if (!id) throw new PhotoError("프로젝트 id가 없어서 사진을 올릴 자리를 정하지 못했어요");
	const k = new Date(now.getTime() + 9 * 3600_000).toISOString(); // Asia/Seoul
	const dot = name.lastIndexOf(".");
	const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
	const stem = clean(dot > 0 ? name.slice(0, dot) : name).slice(0, 60) || "photo";
	return `private/projects/${id}/book/${k.slice(0, 10).replace(/-/g, "")}-${k.slice(11, 19).replace(/:/g, "")}-${rand}-${stem}${ext ? `.${ext}` : ""}`;
}

export const s3Link = (bucket: string, key: string) => `s3://${bucket}/${key}`;

export function parseS3Link(link: string): { bucket: string; key: string } | null {
	const m = /^s3:\/\/([a-z0-9][a-z0-9.-]+)\/(.+)$/.exec(link);
	return m ? { bucket: m[1], key: m[2] } : null;
}

export interface PhotoFile {
	name: string;
	type: string;
	size: number;
	arrayBuffer(): Promise<ArrayBuffer>;
}

export function photoProblem(f: { name: string; type: string; size: number }): string | null {
	if (!PHOTO_EXT.test(f.name) && !/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return "PNG · JPG · GIF · WEBP 사진만 넣을 수 있어요";
	if (f.size > MAX_PHOTO_BYTES) return "사진 한 장은 16MB까지 넣을 수 있어요";
	if (!f.size) return "빈 파일이에요";
	return null;
}

/** A pasted picture has no useful name. */
function nameOf(f: PhotoFile): string {
	if (PHOTO_EXT.test(f.name)) return f.name;
	const ext = f.type === "image/jpeg" ? "jpg" : f.type.replace(/^image\//, "") || "png";
	return `${f.name.replace(/\.[^.]*$/, "") || "photo"}.${ext}`;
}

/**
 * The one place a picture is stored. Returns what the manuscript keeps (`s3://…`); throws
 * `PhotoError` and stores nothing anywhere else when it cannot.
 */
export async function storePhoto(c: S3Config, send: Send, projectId: string, f: PhotoFile): Promise<string> {
	if (!isS3Ready(c)) throw new PhotoError("설정 › 콘텐츠 스튜디오에 S3 버킷과 키를 넣으면 올릴 수 있어요");
	const why = photoProblem(f);
	if (why) throw new PhotoError(why);
	const name = nameOf(f);
	const key = photoKey(projectId, name);
	try {
		await putObject(c, send, key, await f.arrayBuffer(), f.type || mimeOf(name));
	} catch (e) {
		const code = /\((\d{3})\)/.exec(e instanceof Error ? e.message : "")?.[1];
		throw new PhotoError(code ? `사진을 올리지 못했어요 (${code})` : "사진을 올리지 못했어요. 인터넷 연결을 확인해 주세요");
	}
	return s3Link(c.bucket, key);
}

/** Reads bytes of an address (Obsidian `requestUrl` in the plugin). */
export type Fetch = (url: string) => Promise<{ status: number; body: ArrayBuffer }>;

export interface LoadedPhoto {
	blob: Blob;
	url: string;
}

/** Private pictures of one open screen, in memory only. */
export class PhotoCache {
	private items = new Map<string, Promise<LoadedPhoto>>();
	private readonly config: () => S3Config;
	private readonly fetch: Fetch;
	private readonly now: () => Date;
	constructor(config: () => S3Config, fetch: Fetch, now: () => Date = () => new Date()) {
		this.config = config;
		this.fetch = fetch;
		this.now = now;
	}

	get(link: string): Promise<LoadedPhoto> {
		const hit = this.items.get(link);
		if (hit) return hit;
		const p = this.load(link);
		this.items.set(link, p);
		// a failure is not remembered: the next look tries again with a new address
		p.catch(() => this.items.delete(link));
		return p;
	}

	private async load(link: string): Promise<LoadedPhoto> {
		const at = parseS3Link(link);
		const c = this.config();
		if (!at) throw new PhotoError("사진 주소를 읽지 못했어요");
		if (!isS3Ready(c)) throw new PhotoError("이 기기에 S3 키가 없어서 사진을 볼 수 없어요");
		let r: { status: number; body: ArrayBuffer };
		try {
			r = await this.fetch(await presignGet({ ...c, bucket: at.bucket }, at.key, { expires: EXPIRES, now: this.now() }));
		} catch {
			throw new PhotoError("사진을 불러오지 못했어요. 인터넷 연결을 확인해 주세요");
		}
		if (r.status !== 200) throw new PhotoError(`사진을 불러오지 못했어요 (${r.status})`);
		const blob = new Blob([r.body], { type: mimeOf(at.key) });
		return { blob, url: URL.createObjectURL(blob) };
	}

	/** Forget everything (the screen closed). */
	clear(): void {
		for (const p of this.items.values()) void p.then((x) => URL.revokeObjectURL(x.url)).catch(() => undefined);
		this.items.clear();
	}
}

/** A pasted signed S3 address becomes the plain `s3://` link, so no temporary address is ever kept. */
export const withoutSignedAddress = (text: string): string =>
	text.replace(/https:\/\/([a-z0-9][a-z0-9.-]*?)\.s3[.-][a-z0-9-]+\.amazonaws\.com\/([^?\s)>\]"]+)\?[^\s)>\]"]*X-Amz-[^\s)>\]"]*/gi, (_, bucket: string, key: string) => {
		let k = key;
		try {
			k = decodeURIComponent(key);
		} catch {
			/* keep as written */
		}
		return s3Link(bucket, k);
	});
