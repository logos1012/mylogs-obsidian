import type { ImageStore, KeptInfo } from "../../src/studio/private-images.ts";

/** The picture box in memory. Handing the same one to a new `PrivateImages` = the app was opened again. */
export class MemoryBox implements ImageStore {
	readonly items = new Map<string, { info: KeptInfo; bytes: ArrayBuffer }>();
	full = false;
	async get(link: string) {
		return this.items.get(link) ?? null;
	}
	async put(info: KeptInfo, bytes: ArrayBuffer) {
		if (this.full) throw new Error("QuotaExceededError");
		if (this.items.get(info.link)?.info.pending && !info.pending) return;
		this.items.set(info.link, { info, bytes });
	}
	async patch(link: string, change: Partial<Pick<KeptInfo, "used" | "pending">>) {
		const x = this.items.get(link);
		if (x) x.info = { ...x.info, ...change };
	}
	async list() {
		return [...this.items.values()].map((x) => x.info);
	}
	async drop(link: string) {
		if (!this.items.get(link)?.info.pending) this.items.delete(link);
	}
}
