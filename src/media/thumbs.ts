/**
 * Small pictures of the 「미디어」 list: read only when a card is on screen, a few at a time.
 *
 * Public ones are plain addresses. Private ones come through this device's box
 * (`../studio/private-images.ts`) and are drawn small at once, so a page of 16MB photos is never held
 * in memory. Their `blob:` addresses are let go when the screen closes.
 */

import type { PrivateImages } from "../studio/private-images.ts";

/** Pictures read at the same time. */
const LANES = 3;
/** Longest side, for a sharp screen. */
const SIDE = 480;
const WAIT_MS = 60_000;

export interface ThumbJob {
	key: string;
	/** A public address, or the `s3://` link of a private picture. */
	src: string;
}

async function drawn(url: string): Promise<HTMLImageElement> {
	const img = createEl("img", { attr: { alt: "", draggable: "false" } });
	img.decoding = "async";
	let timer = 0;
	try {
		await new Promise<void>((yes, no) => {
			// a picture that never ends must not keep its turn
			timer = window.setTimeout(() => no(new Error("timeout")), WAIT_MS);
			img.addEventListener("load", () => yes(), { once: true });
			img.addEventListener("error", () => no(new Error("image")), { once: true });
			img.src = url;
		});
	} catch (e) {
		img.removeAttribute("src");
		throw e;
	} finally {
		window.clearTimeout(timer);
	}
	return img;
}

/** The picture at list size. The browser turns it the right way up (EXIF) while drawing. */
async function shrink(blob: Blob): Promise<Blob> {
	const url = URL.createObjectURL(blob);
	try {
		const img = await drawn(url);
		const k = Math.min(1, SIDE / Math.max(img.naturalWidth, img.naturalHeight, 1));
		if (k === 1 && blob.size < 300_000) return blob;
		const canvas = createEl("canvas");
		canvas.width = Math.max(1, Math.round((img.naturalWidth || SIDE) * k));
		canvas.height = Math.max(1, Math.round((img.naturalHeight || SIDE) * k));
		canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
		return (await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.82))) ?? blob;
	} finally {
		URL.revokeObjectURL(url);
	}
}

export class Thumbs {
	private readonly images: PrivateImages;
	private readonly watch: IntersectionObserver;
	private readonly jobs = new Map<Element, ThumbJob>();
	/** Cards on screen that wait for their picture, in the order they came. */
	private readonly queue = new Set<Element>();
	private readonly urls = new Map<string, string>();
	private readonly bad = new Set<string>();
	private running = 0;
	private closed = false;

	constructor(images: PrivateImages, scroller: HTMLElement) {
		this.images = images;
		this.watch = new IntersectionObserver(
			(seen) => {
				for (const s of seen) {
					// scrolled past before its turn: not read
					if (s.isIntersecting) this.queue.add(s.target);
					else this.queue.delete(s.target);
				}
				this.pump();
			},
			{ root: scroller, rootMargin: "150px 0px" },
		);
	}

	add(box: HTMLElement, job: ThumbJob): void {
		if (this.bad.has(job.key)) return;
		this.jobs.set(box, job);
		this.watch.observe(box);
	}

	/** The cards were drawn anew. Pictures already read stay. */
	reset(): void {
		this.watch.disconnect();
		this.jobs.clear();
		this.queue.clear();
	}

	/** Try again what failed (new list, back online). */
	forgive(): void {
		this.bad.clear();
	}

	close(): void {
		this.closed = true;
		this.reset();
		for (const u of this.urls.values()) URL.revokeObjectURL(u);
		this.urls.clear();
	}

	private pump(): void {
		while (this.running < LANES && this.queue.size) {
			const box = this.queue.values().next().value!;
			this.queue.delete(box);
			this.watch.unobserve(box);
			const job = this.jobs.get(box);
			this.jobs.delete(box);
			if (!job) continue;
			this.running++;
			void this.fill(box, job).finally(() => {
				this.running--;
				if (!this.closed) this.pump();
			});
		}
	}

	private async fill(box: Element, job: ThumbJob): Promise<void> {
		try {
			const img = await drawn(job.src.startsWith("s3://") ? await this.small(job) : job.src);
			if (!this.closed) box.replaceChildren(img); // the icon stays when it fails
		} catch {
			this.bad.add(job.key);
		}
	}

	private async small(job: ThumbJob): Promise<string> {
		const had = this.urls.get(job.key);
		if (had) return had;
		const blob = await shrink(await this.images.load(job.src));
		if (this.closed) throw new Error("closed");
		const url = URL.createObjectURL(blob);
		const twin = this.urls.get(job.key);
		if (twin) URL.revokeObjectURL(twin);
		this.urls.set(job.key, url);
		return url;
	}
}
