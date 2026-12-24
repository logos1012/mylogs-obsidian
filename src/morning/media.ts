/**
 * The pictures and the music of 「아침 시작」: files of the plugin in the private folder of S3, kept in
 * this device's box once read (`../studio/private-images.ts`), so they are there offline too. Nothing
 * goes into the vault or the plugin folder. Whatever is missing is simply missing: the screen has a
 * warm background of its own and stays silent.
 *
 * Pure module (no Obsidian imports).
 */

import { MORNING_PREFIX } from "../media/model.ts";
import { ImageScope, type PrivateImages, s3Link } from "../studio/private-images.ts";
import type { Track } from "./audio.ts";
import type { Room } from "./model.ts";

export const roomKey = (r: Room) => `${MORNING_PREFIX}room-${r}.jpg`;
export const trackKey = (t: Track) => `${MORNING_PREFIX}music-${t}.m4a`;

/** One open screen's media. */
export class MorningMedia {
	private readonly scope: ImageScope;
	private readonly files: PrivateImages;
	private readonly bucket: string;
	constructor(files: PrivateImages, bucket: string) {
		this.files = files;
		this.bucket = bucket;
		this.scope = new ImageScope(files);
	}

	/** An address for the page, "" when the picture can't be had. */
	async room(r: Room): Promise<string> {
		if (!this.bucket) return "";
		return this.scope.get(s3Link(this.bucket, roomKey(r))).then((x) => x.url, () => "");
	}

	async track(t: Track): Promise<ArrayBuffer> {
		if (!this.bucket) throw new Error("no bucket");
		return (await this.files.load(s3Link(this.bucket, trackKey(t)))).arrayBuffer();
	}

	/** Read everything once, one after another, so tomorrow needs no network. */
	async keep(): Promise<void> {
		if (!this.bucket) return;
		for (const key of [...([1, 2, 3, 4, 5] as const).map(roomKey), trackKey("morning"), trackKey("focus")]) if (!(await this.files.load(s3Link(this.bucket, key)).then(() => true, () => false))) return;
	}

	clear(): void {
		this.scope.clear();
	}
}
