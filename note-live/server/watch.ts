/** Tells when the running note says something else: the folder is watched, and looked at every two seconds as well (a sync may swap files without a word). */

import { type FSWatcher, watch } from "node:fs";
import { realpath } from "node:fs/promises";
import { type Folder, revOf } from "./folder.ts";

const LOOK_MS = 2000;
const SETTLE_MS = 40;
/** A file that is empty or gone may be on its way in: this long it may be so before it counts. */
const GONE_MS = 1200;

export class Watch {
	text: string | null = null;
	at = 0;
	private readonly folder: Folder;
	private readonly tell: (text: string | null) => Promise<void> | void;
	private watcher: FSWatcher | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private busy = false;
	private again = false;
	private blankSince = 0;
	constructor(folder: Folder, tell: (text: string | null) => Promise<void> | void) {
		this.folder = folder;
		this.tell = tell;
	}
	async start(): Promise<void> {
		this.text = await this.folder.now().catch(() => null);
		this.at = Date.now();
		await this.tell(this.text);
		await this.arm();
		setInterval(() => {
			if (!this.watcher) void this.arm();
			void this.look();
		}, LOOK_MS);
	}
	private async arm(): Promise<void> {
		try {
			this.watcher = watch(await realpath(this.folder.root), () => this.soon(SETTLE_MS));
			this.watcher.on("error", () => this.drop());
		} catch {
			this.watcher = null;
		}
	}
	private drop(): void {
		this.watcher?.close();
		this.watcher = null;
	}
	soon(ms: number): void {
		this.timer ??= setTimeout(() => {
			this.timer = null;
			void this.look();
		}, ms);
	}
	/** Read now, and tell when it is another text. */
	async look(): Promise<void> {
		if (this.busy) {
			this.again = true;
			return;
		}
		this.busy = true;
		try {
			do {
				this.again = false;
				const text = await this.folder.now();
				if (!text?.trim() && this.text?.trim()) {
					this.blankSince ||= Date.now();
					if (Date.now() - this.blankSince < GONE_MS) {
						this.soon(GONE_MS / 4);
						continue;
					}
				}
				this.blankSince = 0;
				if (revOf(text) === revOf(this.text)) continue;
				this.text = text;
				this.at = Date.now();
				await this.tell(text);
			} while (this.again);
		} catch {
			// held by another program for a moment: the next look reads it
		} finally {
			this.busy = false;
		}
	}
}
