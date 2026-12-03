/**
 * Wake Up Jake 스튜디오 reads and writes. Notes go through the 유튜브 store (`editVideo`: atomic
 * `vault.process`, `updated` = today); clips are private S3 objects opened with short presigned addresses
 * signed on this device (the key never leaves it, no server).
 */

import type { YtHost } from "../studio/youtube-store.ts";
import { editVideo } from "../studio/youtube-store.ts";
import { isS3Ready, listObjects, presignGet, type S3Object } from "../studio/s3.ts";
import { obsidianSend, s3Config } from "../studio/settings.ts";
import type { Video } from "../studio/youtube-model.ts";
import { type ClipChange, editClip, editClips, origPrefix, viewPrefix } from "./model.ts";
import { normalizePath, Platform, requestUrl, TFile } from "obsidian";
import { mimeOf, putObject } from "../studio/s3.ts";
import { extOfUrl, youtubeKey } from "../studio/youtube-model.ts";
import { editRequired, parseRequired, type ReqShot } from "./required.ts";

export const S3_MISSING = "찍은 클립은 S3에서 봐요. 설정 › 콘텐츠 스튜디오에서 S3 버킷과 키를 넣어 주세요.";

/** `(scene::)` · `(pick::)` · `(part::)` on one clip line. */
export function clipSet(h: YtHost, path: string, clip: string, change: ClipChange): Promise<Video> {
	return editVideo(h, path, (t) => editClip(t, clip, change));
}

/** Several clip lines in one write (편집 순서 바꾸기). */
export function clipSetMany(h: YtHost, path: string, changes: { clip: string; change: ClipChange }[]): Promise<Video> {
	return editVideo(h, path, (t) => editClips(t, changes));
}

// ───────────────────────── 필수 장면 보드 ─────────────────────────

export interface RequiredBoard {
	path: string;
	shots: ReqShot[];
	ref: string;
}

const reqFile = (h: YtHost): TFile | null => {
	const p = normalizePath(h.settings.youtube.requiredShots || "");
	const f = p ? h.app.vault.getAbstractFileByPath(p) : null;
	return f instanceof TFile ? f : null;
};

export const isRequiredPath = (h: YtHost, path: string) => !!h.settings.youtube.requiredShots && normalizePath(h.settings.youtube.requiredShots) === path;

/** The board file (null when it does not exist yet). */
export async function loadRequired(h: YtHost): Promise<RequiredBoard | null> {
	const f = reqFile(h);
	if (!f) return null;
	const r = parseRequired(await h.app.vault.cachedRead(f));
	return { path: f.path, ...r };
}

export const higgsReady = () => Platform.isDesktopApp;

/** One frame: Higgsfield (with `sb_ref`) → download → S3 → `(sb::) (job::)` on the board line. */
export async function drawRequired(h: YtHost, shot: ReqShot, signal?: AbortSignal): Promise<void> {
	if (!higgsReady()) throw new Error("필수 장면 그림은 데스크톱 앱에서 그려요.");
	const c = s3Config(h);
	if (!isS3Ready(c)) throw new Error("그림은 S3에 올려요. 설정 › 콘텐츠 스튜디오에서 S3 버킷과 키를 넣어 주세요.");
	const f = reqFile(h);
	if (!f) throw new Error(`필수 장면 파일이 없어요: ${h.settings.youtube.requiredShots}`);
	const { ref } = parseRequired(await h.app.vault.read(f));
	const { generateFrame } = await import("../studio/youtube-higgs.ts");
	const r = await generateFrame(h.settings.youtube.higgsfieldPath, shot, ref, signal);
	const res = await requestUrl({ url: r.url, method: "GET", throw: false });
	if (res.status >= 300) throw new Error(`그림을 받지 못했어요 (HTTP ${res.status}).`);
	const ext = extOfUrl(r.url);
	const url = await putObject(c, obsidianSend, youtubeKey(c.prefix, "required", `sb-${shot.num}`, ext), res.arrayBuffer, mimeOf(`x.${ext}`));
	await h.app.vault.process(f, (t) => editRequired(t, shot, { sb: url, job: r.job }));
}

/** 「빈 칸 모두 그리기」: every board line without `sb`, one after another; stops at the first failure. */
export async function drawRequiredEmpty(h: YtHost, onStep?: (i: number, n: number, s: ReqShot) => void, signal?: AbortSignal): Promise<{ done: number; total: number }> {
	const b = await loadRequired(h);
	const todo = (b?.shots ?? []).filter((s) => !s.sb);
	let done = 0;
	for (const [i, s] of todo.entries()) {
		if (signal?.aborted) break;
		onStep?.(i + 1, todo.length, s);
		const cur = (await loadRequired(h))?.shots.find((x) => x.num === s.num);
		if (!cur || cur.sb) continue;
		await drawRequired(h, cur, signal);
		done++;
	}
	return { done, total: todo.length };
}

export const s3Ready = (h: YtHost) => isS3Ready(s3Config(h));

const EXPIRES = 3600;
const cache = new Map<string, { url: string; until: number }>();

/** A presigned GET for a private key (1 h), reused for 50 minutes so players don't reload on every redraw. */
export async function signedUrl(h: YtHost, key: string): Promise<string> {
	const hit = cache.get(key);
	if (hit && hit.until > Date.now()) return hit.url;
	const c = s3Config(h);
	if (!isS3Ready(c)) throw new Error(S3_MISSING);
	const url = await presignGet(c, key, { expires: EXPIRES });
	cache.set(key, { url, until: Date.now() + (EXPIRES - 600) * 1000 });
	return url;
}

export interface Storage {
	orig: S3Object[];
	view: S3Object[];
	origBytes: number;
	viewBytes: number;
}

/** Originals and previews of one video (two ListObjectsV2 calls). */
export async function loadStorage(h: YtHost, id: string): Promise<Storage> {
	const c = s3Config(h);
	if (!isS3Ready(c)) throw new Error(S3_MISSING);
	const [orig, view] = await Promise.all([listObjects(c, obsidianSend, origPrefix(id)), listObjects(c, obsidianSend, viewPrefix(id))]);
	const sum = (xs: S3Object[]) => xs.reduce((n, o) => n + o.size, 0);
	return { orig, view, origBytes: sum(orig), viewBytes: sum(view) };
}
