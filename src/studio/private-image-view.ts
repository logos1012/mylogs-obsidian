/**
 * Private pictures on screen: `s3://…/private/projects/…` in any note.
 *
 *   읽기 화면 · 미리보기   a markdown post processor (also what `MarkdownRenderer` and PDF export run)
 *   편집 화면              Obsidian draws `![](주소)` as its own `<img>`; only that element's `src` is
 *                          changed. The text, the widget and the editor state are left alone.
 *
 * Only the bucket of the settings and only that folder; every other image is not touched.
 */

import { ViewPlugin, type EditorView } from "@codemirror/view";
import { type App, MarkdownRenderChild, setIcon } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { IdbImageStore } from "./private-image-store.ts";
import { ImageScope, ownLink, PhotoError, PrivateImages } from "./private-images.ts";
import { obsidianFetch, obsidianSend, s3Config } from "./settings.ts";

/** Longest a renderer (PDF export) waits for the pictures of one block. */
const RENDER_WAIT_MS = 10_000;

const wordOf = (e: unknown) => (e instanceof PhotoError ? e.message : "사진을 불러오지 못했어요");

/** The picture is on screen, or not something this device can draw (HEIC on a desktop). */
const drawn = (img: HTMLImageElement, url: string) =>
	new Promise<void>((yes, no) => {
		img.addEventListener("load", () => yes(), { once: true });
		img.addEventListener("error", () => no(new PhotoError("이 기기에서는 볼 수 없는 사진 형식이에요")), { once: true });
		img.src = url;
	});

/** Fill `img` with a private picture; a quiet box with 「다시 불러오기」 when it can't be shown. */
export async function showPrivateImage(img: HTMLImageElement, link: string, scope: ImageScope): Promise<void> {
	img.removeAttribute("src");
	img.addClass("ml-pimg", "is-loading");
	let here = false;
	try {
		const { url } = await scope.get(link);
		here = true;
		await drawn(img, url);
		img.removeClass("ml-pimg", "is-loading");
	} catch (e) {
		img.removeAttribute("src");
		img.removeClass("is-loading");
		img.addClass("is-off");
		const box = createSpan({ cls: "ml-pimg-miss" });
		setIcon(box.createSpan({ cls: "ml-pimg-ico" }), "image-off");
		box.createSpan({ text: wordOf(e) });
		img.after(box);
		if (here) return; // the bytes are fine, reading them again changes nothing
		const again = box.createEl("button", { text: "다시 불러오기", attr: { type: "button" } });
		again.addEventListener("click", (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			box.remove();
			img.removeClass("is-off");
			void showPrivateImage(img, link, scope);
		});
	}
}

function editorExtension(images: PrivateImages, bucket: () => string) {
	return ViewPlugin.fromClass(
		class {
			private readonly scope = new ImageScope(images);
			private readonly watch: MutationObserver;
			private readonly view: EditorView;
			constructor(view: EditorView) {
				this.view = view;
				this.watch = new MutationObserver((ms) => {
					if (ms.some((m) => m.addedNodes.length)) this.fill();
				});
				this.watch.observe(view.dom, { childList: true, subtree: true });
				this.fill();
			}
			private fill(): void {
				this.view.dom.querySelectorAll<HTMLImageElement>('img[src^="s3://"]').forEach((img) => {
					const link = ownLink(img.getAttribute("src") ?? "", bucket());
					if (!link) return;
					img.removeAttribute("src");
					this.scope.get(link).then(
						(x) => (img.src = x.url),
						(e) => img.setAttribute("title", wordOf(e)),
					);
				});
			}
			destroy(): void {
				this.watch.disconnect();
				this.scope.clear();
			}
		},
	);
}

/** The box and the uploads of this plugin, and private pictures in ordinary notes. */
export function registerPrivateImages(plugin: MyLogsPlugin): PrivateImages {
	// IndexedDB is shared by every vault of this Obsidian: one box per vault
	const vault = (plugin.app as App & { appId?: string }).appId ?? plugin.app.vault.getName();
	const store = new IdbImageStore(`mylogs-private-images-${vault}`);
	const images = new PrivateImages({ config: () => s3Config(plugin), fetch: obsidianFetch, send: obsidianSend, store });
	const bucket = () => plugin.settings.studio.s3Bucket.trim();

	plugin.registerMarkdownPostProcessor((el, ctx) => {
		const found = Array.from(el.querySelectorAll("img"))
			.map((img) => ({ img, link: ownLink(img.getAttribute("src") ?? "", bucket()) }))
			.filter((x) => x.link);
		if (!found.length) return;
		const scope = new ImageScope(images);
		const child = new MarkdownRenderChild(el);
		child.register(() => scope.clear());
		ctx.addChild(child);
		const all = Promise.all(found.map((x) => showPrivateImage(x.img, x.link, scope)));
		return Promise.race([all, new Promise((r) => window.setTimeout(r, RENDER_WAIT_MS))]);
	});
	plugin.registerEditorExtension(editorExtension(images, bucket));

	// what waited for a connection, or for the app to be opened again
	plugin.registerDomEvent(window, "online", () => void images.upload());
	plugin.app.workspace.onLayoutReady(() => void images.upload());
	plugin.register(() => store.close());
	return images;
}
