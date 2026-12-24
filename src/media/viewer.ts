/**
 * One file of 「미디어」, large: the picture or player, what is known about it, its notes and its link.
 *
 * A private video needs a temporary address to play. It goes only into the player, after S3 said the
 * file may be read, and is gone with the window.
 */

import { Modal, Notice, Platform, setIcon } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { expiresFor, sizeLabel } from "../projects/materials.ts";
import { openMaterial, realDeps } from "../projects/materials-actions.ts";
import { ImageScope, PhotoError, s3Link } from "../studio/private-images.ts";
import { presignGet, publicUrl, sign } from "../studio/s3.ts";
import { obsidianSend, s3Config } from "../studio/settings.ts";
import { tip } from "../ui/tip.ts";
import { canDraw, dayOf, linkOf, type MediaFile, THUMB_BYTES } from "./model.ts";
import { M } from "./strings.ts";

export const KIND_ICON = { photo: "image", video: "film", audio: "audio-lines", doc: "file-text" } as const;
const FEW_NOTES = 6;

/** 공개 / 비공개, always with a word: a colour alone is not read by everyone. */
export function seenBadge(el: HTMLElement, open: boolean): HTMLElement {
	const b = el.createSpan({ cls: `mlm-seen ${open ? "is-open" : "is-closed"}` });
	setIcon(b.createSpan({ cls: "mlm-ico" }), open ? "globe" : "lock");
	b.createSpan({ text: open ? M.open : M.closed });
	return b;
}

export class MediaViewer extends Modal {
	private readonly plugin: MyLogsPlugin;
	private readonly files: MediaFile[];
	private at: number;
	private readonly pictures: ImageScope;
	private readonly done: (key: string) => void;
	private seq = 0;

	constructor(plugin: MyLogsPlugin, files: MediaFile[], at: number, done: (key: string) => void) {
		super(plugin.app);
		this.plugin = plugin;
		this.files = files;
		this.at = at;
		this.done = done;
		this.pictures = new ImageScope(plugin.privateImages);
	}

	onOpen(): void {
		this.modalEl.addClass("mylogs-media-modal");
		const step = (by: number) => (e: KeyboardEvent) => {
			// a player uses the arrows itself
			if ((e.target as HTMLElement | null)?.closest?.("video, audio")) return;
			this.move(by);
			return false;
		};
		this.scope.register([], "ArrowLeft", step(-1));
		this.scope.register([], "ArrowRight", step(1));
		this.drawFile();
	}

	onClose(): void {
		this.seq++;
		this.stopMedia();
		this.contentEl.empty();
		this.pictures.clear();
		this.done(this.files[this.at].key);
	}

	private move(by: number): void {
		const to = this.at + by;
		if (to < 0 || to >= this.files.length) return;
		this.at = to;
		const back = (this.contentEl.ownerDocument.activeElement as HTMLElement | null)?.dataset?.nav;
		this.drawFile();
		const nav = this.contentEl.querySelector<HTMLButtonElement>(`[data-nav="${back ?? ""}"]`);
		if (nav && !nav.disabled) nav.focus();
		else this.titleEl.focus();
	}

	/** Lets go of the address and the download. */
	private stopMedia(): void {
		this.contentEl.querySelectorAll<HTMLMediaElement>("video, audio").forEach((v) => {
			v.pause();
			v.removeAttribute("src");
			v.load();
		});
	}

	private drawFile(): void {
		const seq = ++this.seq;
		const f = this.files[this.at];
		this.stopMedia();
		this.contentEl.empty();
		this.titleEl.setText(f.name);
		this.titleEl.setAttr("tabindex", "-1");
		const stage = this.contentEl.createDiv({ cls: "mlm-stage" });
		const show = stage.createDiv({ cls: "mlm-show" });
		const nav = (by: number, icon: string, label: string, name: string) => {
			const b = stage.createEl("button", { cls: `mlm-nav is-${name}`, attr: { type: "button", "aria-label": label, "data-nav": name } });
			setIcon(b, icon);
			b.disabled = !this.files[this.at + by];
			b.addEventListener("click", () => this.move(by));
		};
		if (this.files.length > 1) {
			nav(-1, "chevron-left", M.prev, "prev");
			nav(1, "chevron-right", M.next, "next");
		}
		void this.fillStage(show, f, () => seq === this.seq);
		this.facts(this.contentEl.createDiv({ cls: "mlm-facts" }), f);
	}

	private say(el: HTMLElement, f: MediaFile, text: string): void {
		el.empty();
		const box = el.createDiv({ cls: "mlm-none" });
		setIcon(box.createSpan({ cls: "mlm-none-ico" }), KIND_ICON[f.kind]);
		box.createDiv({ cls: "mlm-none-title", text: M.noPreview });
		if (text) box.createDiv({ text });
	}

	private async fillStage(el: HTMLElement, f: MediaFile, here: () => boolean): Promise<void> {
		if (!f.viewKey) return this.say(el, f, M.noRead);
		const c = s3Config(this.plugin);
		const seenAs = f.viewKey === f.key ? f.kind : /\.jpe?g$/i.test(f.viewKey) ? "photo" : f.kind;
		if (seenAs === "doc") return this.say(el, f, "");
		if (seenAs === "photo" && !canDraw(f.viewKey)) return this.say(el, f, M.noDraw);
		if (seenAs === "photo" && !f.open && f.viewKey === f.key && !f.many && f.size > THUMB_BYTES) return this.say(el, f, M.tooBig);
		el.createDiv({ cls: "mlm-wait", text: M.reading, attr: { role: "status" } });
		try {
			if (seenAs === "photo") {
				const src = f.open ? publicUrl(c, f.viewKey) : (await this.pictures.get(s3Link(c.bucket, f.viewKey))).url;
				if (!here()) return;
				const img = createEl("img", { attr: { alt: f.ai || f.name } });
				img.addEventListener("load", () => here() && el.replaceChildren(img), { once: true });
				img.addEventListener("error", () => here() && this.say(el, f, f.open ? M.failed : M.noDraw), { once: true });
				img.src = src;
				return;
			}
			const src = f.open ? publicUrl(c, f.viewKey) : await this.temporary(f.viewKey);
			if (!here()) return;
			el.empty();
			const v = el.createEl(seenAs === "video" ? "video" : "audio", { attr: { controls: "", preload: "metadata", playsinline: "", controlslist: "nodownload", "aria-label": f.name } });
			// 「주소 복사」 of the browser would hand out the temporary address
			if (!f.open) v.addEventListener("contextmenu", (e) => e.preventDefault());
			v.addEventListener("error", () => here() && v.hasAttribute("src") && this.say(el, f, M.noPlay));
			v.src = src;
		} catch (e) {
			if (here()) this.say(el, f, e instanceof PhotoError ? `${e.message}` : M.failed);
		}
	}

	/** An address for this one look. Asks S3 first, so a refusal is said here and not by the player. */
	private async temporary(key: string): Promise<string> {
		const c = s3Config(this.plugin);
		const s = await sign(c, { method: "HEAD", key });
		const r = await obsidianSend({ url: s.url, method: "HEAD", headers: s.headers });
		if (r.status !== 200) throw new PhotoError(M.status(r.status));
		return presignGet(c, key, { expires: expiresFor(key) });
	}

	private facts(el: HTMLElement, f: MediaFile): void {
		const c = s3Config(this.plugin);
		const top = el.createDiv({ cls: "mlm-facts-top" });
		seenBadge(top, f.open);
		top.createSpan({ cls: "mlm-muted", text: f.open ? M.openTip : M.closedTip });

		const dl = el.createEl("dl");
		const row = (name: string, text: string) => {
			if (!text) return;
			dl.createEl("dt", { text: name });
			dl.createEl("dd", { text });
		};
		row(M.summary, f.ai);
		row(M.owner, [M.ownerTypes[f.owner.type], f.owner.name].filter((x, i, a) => x && a.indexOf(x) === i).join(" · "));
		row(M.side, f.owner.side);
		if (f.many) row(M.set, M.setOf(f.many));
		row(M.date, dayOf(f.modified));
		row(M.size, sizeLabel(f.size));

		const notes = el.createDiv({ cls: "mlm-notes" });
		notes.createEl("h3", { text: M.usedIn });
		if (f.use !== "used") notes.createEl("p", { cls: "mlm-muted", text: f.use === "unused" ? M.unusedOne : M.holds[f.use] });
		if (f.uses.length) {
			const ul = notes.createEl("ul");
			const draw = (from: number, to: number) => {
				for (const u of f.uses.slice(from, to)) {
					const b = ul.createEl("li").createEl("button", { cls: "mlm-note", attr: { type: "button" } });
					setIcon(b.createSpan({ cls: "mlm-ico" }), "file-symlink");
					const t = b.createSpan({ cls: "mlm-note-text" });
					t.createSpan({ text: u.path.slice(u.path.lastIndexOf("/") + 1).replace(/\.md$/, "") });
					t.createSpan({ cls: "mlm-muted", text: [u.path.split("/").slice(0, -1).join(" / "), M.by[u.by]].filter(Boolean).join(" · ") });
					b.addEventListener("click", () => {
						this.close();
						void this.app.workspace.openLinkText(u.path, "", "tab");
					});
				}
			};
			draw(0, FEW_NOTES);
			if (f.uses.length > FEW_NOTES) {
				const more = notes.createEl("button", { cls: "mlm-text-btn", text: M.moreNotes(f.uses.length - FEW_NOTES), attr: { type: "button" } });
				more.addEventListener("click", () => {
					more.remove();
					draw(FEW_NOTES, f.uses.length);
				});
			}
		}

		const acts = el.createDiv({ cls: "mlm-acts" });
		const copy = acts.createEl("button", { cls: "mod-cta", text: M.copy, attr: { type: "button" } });
		copy.addEventListener("click", () => {
			navigator.clipboard.writeText(linkOf(f, c.bucket, (k) => publicUrl(c, k))).then(
				() => new Notice(f.open ? M.copiedOpen : M.copied),
				() => new Notice(M.copyFailed),
			);
		});
		// The original of a video source cannot be read with this key.
		if (f.source === "wake") return;
		const out = acts.createEl("button", { text: M.openOut, attr: { type: "button" } });
		if (!f.open && !Platform.isMobile) tip(out, M.closedTip);
		out.addEventListener("click", () => {
			const go = f.open ? Promise.resolve(realDeps.open(publicUrl(c, f.key))) : openMaterial(this.plugin, { date: "", name: f.name, bucket: c.bucket, key: f.key, size: "" });
			go.catch((e: unknown) => new Notice(f.open ? M.failed : e instanceof Error ? e.message : M.failed));
		});
	}
}
