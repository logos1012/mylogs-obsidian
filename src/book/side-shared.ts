/**
 * What the 삽화 and 도표 sides share: the view as they see it, the line of the paper a picture goes
 * to, and putting it there.
 */

import { MapMode, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { FileSystemAdapter, Platform, requestUrl } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { headerOf, mimeOf } from "../studio/s3.ts";
import type { BookEditor } from "./editor.ts";
import type { Place } from "./illust-flow.ts";
import type { PlaceView } from "./illust-panel.ts";
import { type Anchor, findPlace, keepingCursor, placePicture, subjectAt } from "./illust-place.ts";
import type { Picture } from "./illust-session.ts";
import { plainLine, slotLabel } from "./model.ts";

export interface BookSide {
	/** Hub path of the project. */
	project(): string;
	/** Path of the chapter on the paper. */
	path(): string;
	editor(): BookEditor | null;
	/** The writer has to choose between two versions first. */
	locked(): boolean;
	/** Store a picture in private S3; resolves the `s3://` link. */
	store(f: File): Promise<string>;
	/** This side is on screen. */
	shown(): boolean;
	show(): void;
	toggle(): void;
	/** Draw the side again (when it is this one) and the mark on the button. */
	redraw(): void;
	/** A side lying over the paper gets out of the way. */
	uncover(): void;
}

export type Pin = StateField<number>;

export const folderOf = (project: string) => project.slice(0, project.lastIndexOf("/"));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
export const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export const desktop = (plugin: MyLogsPlugin) => Platform.isDesktopApp && plugin.app.vault.adapter instanceof FileSystemAdapter;

/** Remember a line of the paper and follow it through the edits. */
export function placeAt(side: BookSide, anchor: Anchor, pos: number): Place<Pin> | null {
	const view = side.editor()?.view;
	if (!view) return null;
	// an empty line is held at its start, so words written on it show (and -1: it was deleted)
	const follow = anchor.kind === "empty" ? (p: number, tr: Transaction) => (p < 0 ? p : (tr.changes.mapPos(p, -1, MapMode.TrackDel) ?? -1)) : (p: number, tr: Transaction) => tr.changes.mapPos(p, 1);
	const pin = StateField.define<number>({ create: () => pos, update: (p, tr) => (tr.docChanged ? follow(p, tr) : p) });
	view.dispatch({ effects: StateEffect.appendConfig.of(pin) });
	return { path: side.path(), anchor, pin };
}

/** The paragraph the cursor is in, as a new place. */
export function placeAtCursor(side: BookSide): Place<Pin> | null {
	const state = side.editor()?.view?.state;
	if (!state) return null;
	const { anchor } = subjectAt(state);
	return placeAt(side, anchor, state.doc.line(anchor.line + 1).from);
}

/** Where the picture goes now, on this paper; null when it has to be picked again. */
export function locate(side: BookSide, place: Place<Pin>): number | null {
	const view = side.editor()?.view;
	if (!view || side.path() !== place.path) return null;
	return findPlace(view.state, place.anchor, place.pin ? view.state.field(place.pin, false) : undefined);
}

export function scrollToPlace(side: BookSide, place: Place<Pin>): void {
	const pos = locate(side, place);
	if (pos !== null) side.editor()?.view?.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
}

export function placeView(side: BookSide, place: Place<Pin>): PlaceView {
	const { anchor, path } = place;
	if (side.path() !== path) return { ok: false, text: `「${nameOf(path)}」 꼭지에 넣으려던 그림이에요. 그 꼭지를 열거나 자리를 다시 골라 주세요.`, move: "이 꼭지의 커서 자리로" };
	const pos = locate(side, place);
	if (pos === null) return { ok: false, text: "넣을 자리가 바뀌었어요. 넣을 곳에 커서를 두고 다시 골라 주세요.", move: "커서 자리로 고르기" };
	if (anchor.kind === "empty") {
		const state = side.editor()!.view!.state;
		const here = state.doc.lineAt(state.selection.main.head).from === pos;
		return { ok: true, text: here ? "커서가 있는 빈 줄에 들어가요." : "아까 고른 빈 줄에 들어가요.", move: "커서 자리로 바꾸기" };
	}
	const words = anchor.kind === "slot" ? (slotLabel(anchor.text) ?? "") : anchor.kind === "paragraph" ? plainLine(anchor.text.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "")) : "";
	const short = [...words].length > 18 ? `${[...words].slice(0, 18).join("")}…` : words;
	const text = anchor.kind === "figure" ? "이 그림을 바꿔요." : anchor.kind === "slot" ? `빈 그림 칸${short ? ` 「${short}」` : ""}에 들어가요.` : short ? `「${short}」 문단 아래에 들어가요.` : "이 문단 아래에 들어가요.";
	return { ok: true, text, move: "커서 자리로 바꾸기" };
}

export interface Placing {
	project: string;
	place: Place<Pin>;
	/** Set once uploaded, so a second try does not store it twice. */
	sent: { bytes: ArrayBuffer; link: string } | null;
}

/**
 * Upload a picture (once) and write its line at the place. Resolves the link; null when the writer
 * gave the picture up in the meantime (`alive`).
 */
export async function insertPicture(side: BookSide, job: Placing, picture: Picture, stem: string, caption: string, alive: () => boolean): Promise<string | null> {
	const place = () => {
		const view = side.editor()?.view;
		if (side.locked()) throw new Error("먼저 화면 위에서 어느 글을 남길지 골라 주세요.");
		const pos = side.project() === job.project ? locate(side, job.place) : null;
		if (!view || pos === null) throw new Error("넣을 자리를 다시 골라 주세요. 그림은 그대로 있어요.");
		return { view, pos };
	};
	place();
	if (job.sent?.bytes !== picture.bytes) job.sent = { bytes: picture.bytes, link: await side.store(new File([picture.bytes], `${stem}.${EXT[picture.type] ?? "png"}`, { type: picture.type })) };
	const link = job.sent.link;
	// the writer may be in the middle of a syllable on the paper
	for (let i = 0; side.editor()?.composing && i < 50; i++) await sleep(100);
	if (!alive()) return null;
	const { view, pos } = place();
	const spec = placePicture(view.state, job.place.anchor.kind, pos, link, caption);
	if (!spec) throw new Error("넣을 자리를 다시 골라 주세요. 그림은 그대로 있어요.");
	view.dispatch(keepingCursor(view.state, spec, pos));
	return link;
}

/** A finished job's temporary address → the picture itself. */
export async function fetchPicture(url: string): Promise<Picture> {
	const r = await requestUrl({ url, throw: false }).catch(() => null);
	if (!r || r.status !== 200) throw new Error("그림을 받아 오지 못했어요. 인터넷 연결을 확인해 주세요.");
	const type = headerOf(r.headers, "content-type").split(";")[0];
	return { bytes: r.arrayBuffer, type: EXT[type] ? type : mimeOf(url.split("?")[0]) };
}

/** Bytes of a private `s3://` picture, for a reference. */
export const loadPrivate = (plugin: MyLogsPlugin) => async (link: string) => {
	const blob = await plugin.privateImages.load(link);
	return { bytes: await blob.arrayBuffer(), type: blob.type };
};
