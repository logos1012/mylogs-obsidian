/**
 * Study dialogs, menus and toasts as plain DOM on `document.body` (no Obsidian import, so the design
 * preview can load them). They are NotebookLM-style: a dimmed backdrop, a rounded card, pill buttons.
 */

import { node } from "./render.ts";

export interface ModalAction {
	label: string;
	primary?: boolean;
	/** Return false to keep the dialog open. */
	run?: (body: HTMLElement) => boolean | void | Promise<boolean | void>;
}

export interface ModalOptions {
	title: string;
	small?: boolean;
	/** A big one (소스 모아 보기): most of the window. */
	wide?: boolean;
	body: (el: HTMLElement, close: () => void) => void;
	actions?: ModalAction[];
	/** Left side of the footer. */
	left?: (el: HTMLElement) => void;
	onClose?: () => void;
}

export interface ModalHandle {
	el: HTMLElement;
	body: HTMLElement;
	footer: HTMLElement;
	close(): void;
}

const stack: ModalHandle[] = [];

export function openModal(o: ModalOptions): ModalHandle {
	const bk = node(document.body, "div", "mst-bk");
	const m = node(bk, "div", `mst-modal${o.small ? " is-sm" : ""}${o.wide ? " is-wide" : ""}`);
	const head = node(m, "div", "mst-mh");
	node(head, "h2", "", o.title);
	const x = node(head, "button", "mst-ib", "×");
	x.type = "button";
	const body = node(m, "div", "mst-mb");
	const foot = node(m, "div", "mst-mf");
	let closed = false;
	const handle: ModalHandle = {
		el: bk,
		body,
		footer: foot,
		close() {
			if (closed) return;
			closed = true;
			bk.remove();
			const i = stack.indexOf(handle);
			if (i >= 0) stack.splice(i, 1);
			o.onClose?.();
		},
	};
	x.addEventListener("click", () => handle.close());
	bk.addEventListener("mousedown", (e) => {
		if (e.target === bk) handle.close();
	});
	if (o.left) o.left(node(foot, "div", "mst-mf-l"));
	node(foot, "div", "mst-grow");
	for (const a of o.actions ?? []) {
		const b = node(foot, "button", `mst-pill${a.primary ? " is-pri" : ""}`, a.label);
		b.type = "button";
		b.addEventListener("click", async () => {
			const r = await a.run?.(body);
			if (r !== false) handle.close();
		});
	}
	o.body(body, () => handle.close());
	stack.push(handle);
	return handle;
}

export function closeTopModal(): boolean {
	const m = stack[stack.length - 1];
	if (!m) return false;
	m.close();
	return true;
}

export const hasModal = () => stack.length > 0;

export function promptText(o: { title: string; label?: string; value?: string; placeholder?: string; ok?: string; note?: string }): Promise<string | null> {
	return new Promise((resolve) => {
		let done = false;
		let input!: HTMLInputElement;
		const finish = (v: string | null) => {
			if (!done) {
				done = true;
				resolve(v);
			}
		};
		const h = openModal({
			title: o.title,
			small: true,
			body: (el) => {
				if (o.label) node(el, "p", "mst-lead", o.label);
				input = node(el, "input");
				input.type = "text";
				input.value = o.value ?? "";
				input.placeholder = o.placeholder ?? "";
				if (o.note) node(el, "div", "mst-note", o.note);
				input.addEventListener("keydown", (e) => {
					if (e.key === "Enter" && !e.isComposing) {
						e.preventDefault();
						finish(input.value.trim() || null);
						h.close();
					}
				});
			},
			actions: [
				{ label: "취소", run: () => void finish(null) },
				{ label: o.ok ?? "확인", primary: true, run: () => void finish(input.value.trim() || null) },
			],
			onClose: () => finish(null),
		});
		setTimeout(() => {
			input.focus();
			input.select();
		}, 30);
	});
}

export function confirmBox(o: { title: string; text: string; ok?: string }): Promise<boolean> {
	return new Promise((resolve) => {
		let done = false;
		const finish = (v: boolean) => {
			if (!done) {
				done = true;
				resolve(v);
			}
		};
		openModal({
			title: o.title,
			small: true,
			body: (el) => void node(el, "p", "mst-lead", o.text),
			actions: [
				{ label: "취소", run: () => void finish(false) },
				{ label: o.ok ?? "확인", primary: true, run: () => void finish(true) },
			],
			onClose: () => finish(false),
		});
	});
}

export function chooseOne<T>(o: { title: string; lead?: string; items: { label: string; value: T; depth?: number }[]; ok?: string }): Promise<T | null> {
	return new Promise((resolve) => {
		let done = false;
		let pick: T | null = null;
		const finish = (v: T | null) => {
			if (!done) {
				done = true;
				resolve(v);
			}
		};
		openModal({
			title: o.title,
			small: true,
			body: (el) => {
				if (o.lead) node(el, "p", "mst-lead", o.lead);
				const rows: HTMLElement[] = [];
				for (const it of o.items) {
					const r = node(el, "div", "mst-srow");
					r.style.paddingLeft = `${12 + (it.depth ?? 0) * 14}px`;
					const cb = node(r, "span", "mst-cb");
					node(r, "span", "mst-nm", it.label);
					rows.push(r);
					r.addEventListener("click", () => {
						pick = it.value;
						rows.forEach((x) => {
							x.querySelector(".mst-cb")!.className = "mst-cb";
							x.querySelector(".mst-cb")!.textContent = "";
						});
						cb.className = "mst-cb is-on";
						cb.textContent = "✓";
					});
				}
			},
			actions: [
				{ label: "취소", run: () => void finish(null) },
				{
					label: o.ok ?? "확인",
					primary: true,
					run: () => {
						if (pick === null) return false;
						finish(pick);
						return true;
					},
				},
			],
			onClose: () => finish(null),
		});
	});
}

// ---------------------------------------------------------------------------------------------

export interface MenuItem {
	label: string;
	icon?: string;
	danger?: boolean;
	run: () => void;
}

let menuEl: HTMLElement | null = null;
let menuOff: (() => void) | null = null;

export function closeMenu(): void {
	menuEl?.remove();
	menuEl = null;
	menuOff?.();
	menuOff = null;
}

export function openMenu(at: { x: number; y: number }, items: (MenuItem | "-")[], icon: (el: HTMLElement, name: string) => void): void {
	closeMenu();
	const m = node(document.body, "div", "mst-menu");
	for (const it of items) {
		if (it === "-") {
			node(m, "hr");
			continue;
		}
		const b = node(m, "button", it.danger ? "is-bad" : "");
		b.type = "button";
		if (it.icon) icon(node(b, "span", "mst-ic"), it.icon);
		node(b, "span", "", it.label);
		b.addEventListener("click", () => {
			closeMenu();
			it.run();
		});
	}
	menuEl = m;
	const w = m.offsetWidth || 200;
	const h = m.offsetHeight || 40 * items.length;
	m.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - w - 8))}px`;
	m.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - h - 8))}px`;
	const away = (e: MouseEvent) => {
		if (!m.contains(e.target as Node)) closeMenu();
	};
	setTimeout(() => document.addEventListener("mousedown", away), 0);
	menuOff = () => document.removeEventListener("mousedown", away);
}

let toastTimer = 0;
export function toast(text: string, ms = 3600): void {
	document.querySelectorAll(".mst-toast").forEach((e) => e.remove());
	const t = node(document.body, "div", "mst-toast", text);
	window.clearTimeout(toastTimer);
	toastTimer = window.setTimeout(() => t.remove(), ms);
}
