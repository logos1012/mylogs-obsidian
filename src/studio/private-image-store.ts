/** The picture box of `./private-images.ts` in this device's IndexedDB: outside the vault, so it is never synced. */

import type { ImageStore, KeptInfo } from "./private-images.ts";

/** Facts and bytes apart: making room reads the facts of every picture, never the pictures. */
const INFO = "info";
const BYTES = "bytes";

const done = (tx: IDBTransaction) =>
	new Promise<void>((yes, no) => {
		tx.oncomplete = () => yes();
		tx.onabort = tx.onerror = () => no(tx.error ?? new Error("IndexedDB"));
	});

export class IdbImageStore implements ImageStore {
	private db: Promise<IDBDatabase> | null = null;
	private readonly name: string;
	constructor(name: string) {
		this.name = name;
	}

	private open(): Promise<IDBDatabase> {
		if (this.db) return this.db;
		const p = new Promise<IDBDatabase>((yes, no) => {
			const r = indexedDB.open(this.name, 1);
			r.onupgradeneeded = () => {
				r.result.createObjectStore(INFO, { keyPath: "link" });
				r.result.createObjectStore(BYTES);
			};
			r.onsuccess = () => {
				// the system may close it (iOS in the background): the next use opens it again
				r.result.onclose = () => (this.db = null);
				r.result.onversionchange = () => this.close();
				yes(r.result);
			};
			r.onerror = () => no(r.error ?? new Error("IndexedDB"));
		});
		this.db = p;
		p.catch(() => (this.db = null));
		return p;
	}

	close(): void {
		void this.db?.then((d) => d.close()).catch(() => undefined);
		this.db = null;
	}

	private async tx(stores: string[], mode: IDBTransactionMode): Promise<IDBTransaction> {
		try {
			return (await this.open()).transaction(stores, mode);
		} catch {
			this.db = null; // a closed connection
			return (await this.open()).transaction(stores, mode);
		}
	}

	async get(link: string): Promise<{ info: KeptInfo; bytes: ArrayBuffer } | null> {
		const tx = await this.tx([INFO, BYTES], "readonly");
		const info = tx.objectStore(INFO).get(link) as IDBRequest<KeptInfo | undefined>;
		const bytes = tx.objectStore(BYTES).get(link) as IDBRequest<ArrayBuffer | undefined>;
		await done(tx);
		return info.result && bytes.result ? { info: info.result, bytes: bytes.result } : null;
	}

	/** Read the facts, then change them, in one transaction. */
	private async change(link: string, then: (old: KeptInfo | undefined, info: IDBObjectStore, bytes: IDBObjectStore) => void): Promise<void> {
		const tx = await this.tx([INFO, BYTES], "readwrite");
		const info = tx.objectStore(INFO);
		const r = info.get(link) as IDBRequest<KeptInfo | undefined>;
		r.onsuccess = () => then(r.result, info, tx.objectStore(BYTES));
		await done(tx);
	}

	async put(next: KeptInfo, data: ArrayBuffer): Promise<void> {
		// asks the system not to clear the box by itself while something waits in it
		if (next.pending) void navigator.storage?.persist?.().catch(() => undefined);
		await this.change(next.link, (old, info, bytes) => {
			if (old?.pending && !next.pending) return;
			info.put(next);
			bytes.put(data, next.link);
		});
	}

	patch(link: string, change: Partial<Pick<KeptInfo, "used" | "pending">>): Promise<void> {
		return this.change(link, (old, info) => {
			if (old) info.put({ ...old, ...change });
		});
	}

	drop(link: string): Promise<void> {
		return this.change(link, (old, info, bytes) => {
			if (old?.pending) return;
			info.delete(link);
			bytes.delete(link);
		});
	}

	async list(): Promise<KeptInfo[]> {
		const tx = await this.tx([INFO], "readonly");
		const r = tx.objectStore(INFO).getAll() as IDBRequest<KeptInfo[]>;
		await done(tx);
		return r.result;
	}
}
