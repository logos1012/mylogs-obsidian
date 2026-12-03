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
import { editClip, origPrefix, viewPrefix } from "./model.ts";

export const S3_MISSING = "찍은 클립은 S3에서 봐요. 설정 › 콘텐츠 스튜디오에서 S3 버킷과 키를 넣어 주세요.";

/** `(scene::)` · `(pick::)` on one clip line. */
export function clipSet(h: YtHost, path: string, clip: string, change: { scene?: string; pick?: boolean }): Promise<Video> {
	return editVideo(h, path, (t) => editClip(t, clip, change));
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
