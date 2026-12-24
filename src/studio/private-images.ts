/**
 * 비공개 사진 — private S3 pictures and the box this device keeps them in (일기, 책 쓰기, 일반 노트).
 *
 * A note only ever holds `s3://버킷/키`. To show one, the plugin looks in the box first; when it is
 * not there it signs a short GET address, reads the bytes at once and keeps them. The signed address
 * is never given to the page, a note, a log or an error message, so nothing on screen can expire.
 *
 * A new picture goes into the box before anything else, marked `pending`, and is uploaded from
 * there. Pending pictures stay until S3 has them; the box never drops one to make room.
 *
 * Pure module apart from what is injected (`fetch`, `send`, `store`).
 */

import { isPrivateKey, isS3Ready, mimeOf, presignGet, putPrivate, type S3Config, S3HttpError, type Send } from "./s3.ts";

/** The only folder the AWS keys may use for private pictures. */
export const PRIVATE_IMAGES = "private/projects/";
export const MAX_PHOTO_BYTES = 16 * 1024 * 1024;
/** How much this device keeps. */
export const BOX_BYTES = 500 * 1024 * 1024;
const EXPIRES = 3600;
const READ_MS = 90_000;
const SEND_MS = 300_000;
/** Reads from S3 at the same time. */
const LANES = 4;
/** A look is written down at most this often per picture. */
const TOUCH_MS = 60_000;

/** What the writer reads when something fails (no address, no key, no S3 message). */
export class PhotoError extends Error {}

export const s3Link = (bucket: string, key: string) => `s3://${bucket}/${key}`;

export function parseS3Link(link: string): { bucket: string; key: string } | null {
	const m = /^s3:\/\/([a-z0-9][a-z0-9.-]+)\/(.+)$/.exec(link);
	return m ? { bucket: m[1], key: m[2] } : null;
}

const inFolder = (key: string) => key.startsWith(PRIVATE_IMAGES) && isPrivateKey(key);

/** The `s3://` link when `src` is a private picture of the set bucket; "" for anything else. A renderer may have %-encoded it. */
export function ownLink(src: string, bucket: string): string {
	if (!bucket || !src.startsWith("s3://")) return "";
	let link = src;
	try {
		link = decodeURI(src);
	} catch {
		/* as written */
	}
	const at = parseS3Link(link);
	return at && at.bucket === bucket && inFolder(at.key) ? link : "";
}

/** What the settings of this device still need before a picture can be uploaded. */
export function missingS3(c: S3Config): string[] {
	return [!c.bucket && "S3 버킷", !c.region && "S3 리전", !c.accessKeyId && "AWS 액세스 키 ID", !c.secretAccessKey && "AWS 시크릿 키"].filter((x): x is string => !!x);
}

const TYPES: Record<string, string> = { svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif", heif: "image/heif", tif: "image/tiff", tiff: "image/tiff" };
export const imageType = (key: string) => TYPES[key.split(".").pop()?.toLowerCase() ?? ""] ?? mimeOf(key);

// ───────────────────────── the box ─────────────────────────

export interface KeptInfo {
	link: string;
	type: string;
	size: number;
	/** Last looked at (ms). */
	used: number;
	/** S3 does not have it yet. */
	pending: boolean;
}

/** The box on this device (`./private-image-store.ts`: IndexedDB). */
export interface ImageStore {
	get(link: string): Promise<{ info: KeptInfo; bytes: ArrayBuffer } | null>;
	/** Never replaces a pending picture with one read from S3. */
	put(info: KeptInfo, bytes: ArrayBuffer): Promise<void>;
	patch(link: string, change: Partial<Pick<KeptInfo, "used" | "pending">>): Promise<void>;
	list(): Promise<KeptInfo[]>;
	/** Does nothing when the picture is pending. */
	drop(link: string): Promise<void>;
}

/** Reads bytes of an address (Obsidian `requestUrl` in the plugin). */
export type Fetch = (url: string) => Promise<{ status: number; body: ArrayBuffer }>;

export interface PrivateImagesOptions {
	config: () => S3Config;
	fetch: Fetch;
	send: Send;
	store: ImageStore;
	now?: () => Date;
	limit?: number;
}

export interface UploadState {
	/** Pictures S3 does not have yet. */
	pending: ReadonlySet<string>;
	uploading: boolean;
	/** Why the last try stopped, "" when nothing is wrong. */
	problem: string;
}

function within<T>(ms: number, p: Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout>;
	return Promise.race([p, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("timeout")), ms)))]).finally(() => clearTimeout(timer));
}

/** One per plugin: every screen shows and stores private pictures through it. */
export class PrivateImages {
	private readonly o: PrivateImagesOptions;
	private readonly reading = new Map<string, Promise<Blob>>();
	private readonly listeners = new Set<() => void>();
	private lanes = 0;
	private readonly waiting: (() => void)[] = [];
	private pending = new Set<string>();
	private problem = "";
	private running: Promise<void> | null = null;
	private again = false;

	constructor(o: PrivateImagesOptions) {
		this.o = o;
	}

	private get now(): Date {
		return this.o.now?.() ?? new Date();
	}

	get state(): UploadState {
		return { pending: this.pending, uploading: !!this.running, problem: this.problem };
	}

	/** Called whenever `state` changes. Returns the way to stop. */
	onChange(cb: () => void): () => void {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}

	private changed(): void {
		for (const cb of [...this.listeners]) cb();
	}

	// ── show ──

	/** The picture: from the box, else from S3 (and then kept). Throws `PhotoError`. */
	load(link: string): Promise<Blob> {
		const hit = this.reading.get(link);
		if (hit) return hit;
		const p = this.read(link).finally(() => this.reading.delete(link));
		this.reading.set(link, p);
		return p;
	}

	private async read(link: string): Promise<Blob> {
		const at = parseS3Link(link);
		if (!at) throw new PhotoError("사진 주소를 읽지 못했어요");
		const used = this.now.getTime();
		const kept = await this.o.store.get(link).catch(() => null);
		if (kept) {
			if (used - kept.info.used >= TOUCH_MS) void this.o.store.patch(link, { used }).catch(() => undefined);
			return new Blob([kept.bytes], { type: kept.info.type });
		}
		const c = this.o.config();
		if (!isS3Ready(c)) throw new PhotoError("이 기기에 S3 키가 없어서 사진을 볼 수 없어요");
		const body = await this.lane(() => this.fromS3({ ...c, bucket: at.bucket }, at.key));
		const type = imageType(at.key);
		try {
			await this.o.store.put({ link, type, size: body.byteLength, used, pending: false }, body);
			await this.tidy(link);
		} catch {
			/* no room on this device: shown now, read again next time */
		}
		return new Blob([body], { type });
	}

	private async fromS3(c: S3Config, key: string): Promise<ArrayBuffer> {
		let r: { status: number; body: ArrayBuffer };
		try {
			// signed for this one read, so an address is never old when it is used
			r = await within(READ_MS, this.o.fetch(await presignGet(c, key, { expires: EXPIRES, now: this.now })));
		} catch {
			throw new PhotoError("사진을 불러오지 못했어요. 인터넷 연결을 확인해 주세요");
		}
		// S3 answers 403, not 404, to a key that may not list the folder
		if (r.status === 403 || r.status === 404) throw new PhotoError(`사진을 불러오지 못했어요 (${r.status}). 넣은 기기에서 아직 올리지 않았거나, 이 기기의 S3 키로 볼 수 없는 사진이에요`);
		if (r.status !== 200 || !r.body.byteLength) throw new PhotoError(`사진을 불러오지 못했어요 (${r.status})`);
		return r.body;
	}

	private async lane<T>(work: () => Promise<T>): Promise<T> {
		if (this.lanes >= LANES) await new Promise<void>((go) => this.waiting.push(go));
		else this.lanes++;
		try {
			return await work();
		} finally {
			const next = this.waiting.shift();
			if (next) next();
			else this.lanes--;
		}
	}

	/** Over the limit: the ones not looked at for the longest go first. Pending ones never go. */
	private async tidy(fresh: string): Promise<void> {
		const all = await this.o.store.list();
		let total = all.reduce((n, x) => n + x.size, 0);
		const limit = this.o.limit ?? BOX_BYTES;
		for (const x of all.filter((i) => !i.pending && i.link !== fresh).sort((a, b) => a.used - b.used)) {
			if (total <= limit) return;
			await this.o.store.drop(x.link);
			total -= x.size;
		}
	}

	/** Let go of kept pictures this device needs no more. One that waits to be uploaded stays. */
	async forget(old: (link: string) => boolean): Promise<void> {
		for (const x of await this.o.store.list()) if (!x.pending && old(x.link)) await this.o.store.drop(x.link);
	}

	// ── store ──

	/**
	 * Take a new picture. When this returns the bytes are safe (in the box, or already in S3 when the
	 * box cannot be used) and the link may go into the note. Call `upload` next.
	 */
	async add(link: string, bytes: ArrayBuffer, type: string): Promise<void> {
		const at = parseS3Link(link);
		if (!at || !inFolder(at.key)) throw new PhotoError("사진을 올릴 자리를 정하지 못했어요");
		try {
			await this.o.store.put({ link, type, size: bytes.byteLength, used: this.now.getTime(), pending: true }, bytes);
		} catch {
			const why = await this.send(link, bytes, type);
			if (why) throw new PhotoError(`이 기기에 사진을 보관할 자리가 없고, 올리지도 못했어요. ${why}`);
			return;
		}
		this.pending = new Set(this.pending).add(link);
		await this.tidy(link).catch(() => undefined);
		this.changed();
	}

	/** Upload everything that waits, oldest first. One run at a time; a call during a run joins it. */
	upload(): Promise<void> {
		this.again = true;
		this.running ??= this.run();
		return this.running;
	}

	private async run(): Promise<void> {
		const tried = new Set<string>();
		let problem = "";
		try {
			while (this.again) {
				this.again = false;
				const waiting = (await this.o.store.list()).filter((x) => x.pending).sort((a, b) => a.used - b.used);
				this.pending = new Set(waiting.map((x) => x.link));
				this.changed();
				for (const { link } of waiting) {
					if (tried.has(link)) continue;
					tried.add(link);
					const kept = await this.o.store.get(link);
					if (!kept) continue;
					const why = await this.send(link, kept.bytes, kept.info.type);
					if (why) {
						problem = why;
						continue;
					}
					await this.o.store.patch(link, { pending: false });
					this.pending = new Set([...this.pending].filter((x) => x !== link));
					this.changed();
				}
			}
		} catch {
			problem = "이 기기의 사진 보관함을 열지 못했어요";
		}
		this.problem = this.pending.size || problem ? problem : "";
		this.running = null;
		this.changed();
	}

	/** One upload. Returns why it failed, "" when S3 has it. */
	private async send(link: string, bytes: ArrayBuffer, type: string): Promise<string> {
		const at = parseS3Link(link)!;
		const c = this.o.config();
		const missing = missingS3(c);
		if (missing.length) return `이 기기의 설정 › 콘텐츠 스튜디오에 ${missing.join(", ")} 입력이 필요해요`;
		try {
			await within(SEND_MS, putPrivate({ ...c, bucket: at.bucket }, this.o.send, at.key, bytes, type));
			return "";
		} catch (e) {
			if (!(e instanceof S3HttpError)) return "인터넷이 연결되면 올릴게요";
			return e.status === 403 ? "이 기기의 S3 키로는 올릴 수 없어요 (403)" : `S3가 받지 않았어요 (${e.status})`;
		}
	}
}

// ───────────────────────── one screen ─────────────────────────

export interface LoadedPhoto {
	blob: Blob;
	url: string;
}

/** The `blob:` addresses of one open screen. `clear` when it closes. */
export class ImageScope {
	private items = new Map<string, Promise<LoadedPhoto>>();
	private urls = new Map<string, string>();
	private readonly images: PrivateImages;
	constructor(images: PrivateImages) {
		this.images = images;
	}

	get(link: string): Promise<LoadedPhoto> {
		const hit = this.items.get(link);
		if (hit) return hit;
		const p = this.images.load(link).then((blob) => {
			const url = URL.createObjectURL(blob);
			if (this.items.get(link) === p) this.urls.set(link, url);
			return { blob, url };
		});
		this.items.set(link, p);
		// a failure is not remembered: the next look tries again with a new address
		p.catch(() => this.items.get(link) === p && this.items.delete(link));
		return p;
	}

	/** The address when the picture is already here. */
	peek(link: string): string {
		return this.urls.get(link) ?? "";
	}

	/** Forget everything (the screen closed). */
	clear(): void {
		for (const p of this.items.values()) void p.then((x) => URL.revokeObjectURL(x.url)).catch(() => undefined);
		this.items.clear();
		this.urls.clear();
	}
}
