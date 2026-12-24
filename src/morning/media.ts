/**
 * The pictures and the music of 「아침 시작」: files of the plugin in the private folder of S3, kept in
 * this device's box once read (`../studio/private-images.ts`), so they are there offline too. Nothing
 * goes into the vault or the plugin folder. Whatever is missing is simply missing: the screen has a
 * warm background of its own and stays silent.
 *
 * Pure module (no Obsidian imports).
 */

import { MORNING_DAYS, MORNING_PREFIX } from "../media/model.ts";
import { addDays } from "../parser.ts";
import { ImageScope, ownLink, type PrivateImages, s3Link } from "../studio/private-images.ts";
import type { Track } from "./audio.ts";
import type { Room } from "./model.ts";

export const roomKey = (r: Room) => `${MORNING_PREFIX}room-${r}.jpg`;
export const trackKey = (t: Track) => `${MORNING_PREFIX}music-${t}.m4a`;

/** The picture of a day: one for each day of the year. 2월 29일 borrows the day before. */
export function dayKey(date: string): string {
	const d = date.slice(5, 7) + date.slice(8, 10);
	return `${MORNING_DAYS}${d === "0229" ? "0228" : d}.jpg`;
}
/** Days ahead that are kept on this device, so a morning without network has its picture. */
export const DAYS_AHEAD = 3;
export const daysToKeep = (date: string) => Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => dayKey(addDays(date, i)));

/**
 * How dark the veil between a picture and the text must be, from how bright the picture gets
 * (0…255): dim pictures stay visible, white ones still leave the lightest small text at 4.5 : 1.
 */
export function veilFor(bright: number): number {
	const need = bright <= 88 ? 0 : (bright - 88) / (bright - 20);
	return Math.round(Math.min(0.8, Math.max(0.5, need + 0.06)) * 100) / 100;
}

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

	/** Today's picture, "" when there is none (yet). */
	async day(date: string): Promise<string> {
		if (!this.bucket) return "";
		return this.scope.get(s3Link(this.bucket, dayKey(date))).then((x) => x.url, () => "");
	}

	/** A picture a news note names. Only from the private folder of the user's own bucket; never from the web. */
	async news(link: string): Promise<string> {
		const own = ownLink(link, this.bucket);
		return own ? this.scope.get(own).then((x) => x.url, () => "") : "";
	}

	async track(t: Track): Promise<ArrayBuffer> {
		if (!this.bucket) throw new Error("no bucket");
		return (await this.files.load(s3Link(this.bucket, trackKey(t)))).arrayBuffer();
	}

	/** Read what the next mornings need, one after another, and let go of the pictures of days gone by. */
	async keep(date: string): Promise<void> {
		if (!this.bucket) return;
		const days = daysToKeep(date).map((k) => s3Link(this.bucket, k));
		const all = s3Link(this.bucket, MORNING_DAYS);
		await this.files.forget((l) => l.startsWith(all) && !days.includes(l)).catch(() => undefined);
		// a day without a picture does not stop the others
		for (const l of days) await this.files.load(l).catch(() => undefined);
		for (const key of [...([1, 2, 3, 4, 5] as const).map(roomKey), trackKey("morning"), trackKey("focus")]) if (!(await this.files.load(s3Link(this.bucket, key)).then(() => true, () => false))) return;
	}

	clear(): void {
		this.scope.clear();
	}
}
