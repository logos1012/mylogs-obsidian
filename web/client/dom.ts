/** The small helpers Obsidian adds to the page (`createDiv`, `setText` …), for the screens of `src/`. */

type Info = { cls?: string | string[]; text?: string | DocumentFragment; attr?: Record<string, string | number | boolean | null>; title?: string; type?: string; value?: string; placeholder?: string; href?: string; parent?: Node; prepend?: boolean };

function make(tag: string, o?: Info | string, on?: (el: HTMLElement) => void): HTMLElement {
	const el = document.createElement(tag);
	const i: Info = typeof o === "string" ? { cls: o } : (o ?? {});
	if (i.cls) el.className = Array.isArray(i.cls) ? i.cls.join(" ") : i.cls;
	if (i.text !== undefined) setText(el, i.text);
	for (const [k, v] of Object.entries(i.attr ?? {})) setAttr(el, k, v);
	for (const k of ["title", "type", "value", "placeholder", "href"] as const) if (i[k] !== undefined) (el as unknown as Record<string, unknown>)[k] = i[k];
	on?.(el);
	return el;
}
function setText(el: Element, v: string | DocumentFragment): void {
	if (typeof v === "string") el.textContent = v;
	else el.replaceChildren(v);
}
function setAttr(el: Element, k: string, v: string | number | boolean | null): void {
	if (v === null) el.removeAttribute(k);
	else el.setAttribute(k, String(v));
}

const add = (proto: object, all: Record<string, unknown>) => {
	for (const [k, value] of Object.entries(all)) if (!(k in proto)) Object.defineProperty(proto, k, { value, writable: true, configurable: true });
};
const child = (tag: string) =>
	function (this: Node, o?: Info | string, on?: (el: HTMLElement) => void): HTMLElement {
		const el = make(tag, o, on);
		if (typeof o === "object" && o.prepend) this.insertBefore(el, this.firstChild);
		else this.appendChild(el);
		return el;
	};

add(Node.prototype, {
	createEl(this: Node, tag: string, o?: Info | string, on?: (el: HTMLElement) => void) {
		return child(tag).call(this, o, on);
	},
	createDiv: child("div"),
	createSpan: child("span"),
	empty(this: Node) {
		while (this.lastChild) this.removeChild(this.lastChild);
	},
	detach(this: Node) {
		this.parentNode?.removeChild(this);
	},
	appendText(this: Node, v: string) {
		this.appendChild(document.createTextNode(v));
	},
	instanceOf(this: Node, t: new () => unknown) {
		return this instanceof t;
	},
});
add(Element.prototype, {
	setText(this: Element, v: string | DocumentFragment) {
		setText(this, v);
	},
	getText(this: Element) {
		return this.textContent ?? "";
	},
	setAttr(this: Element, k: string, v: string | number | boolean | null) {
		setAttr(this, k, v);
	},
	getAttr(this: Element, k: string) {
		return this.getAttribute(k);
	},
	addClass(this: Element, ...c: string[]) {
		this.classList.add(...c);
	},
	removeClass(this: Element, ...c: string[]) {
		this.classList.remove(...c);
	},
	toggleClass(this: Element, c: string | string[], on: boolean) {
		for (const x of Array.isArray(c) ? c : [c]) this.classList.toggle(x, on);
	},
	hasClass(this: Element, c: string) {
		return this.classList.contains(c);
	},
});
add(HTMLElement.prototype, {
	show(this: HTMLElement) {
		this.style.display = "";
	},
	hide(this: HTMLElement) {
		this.style.display = "none";
	},
	toggle(this: HTMLElement, on: boolean) {
		this.style.display = on ? "" : "none";
	},
});
Object.assign(window, {
	activeDocument: document,
	activeWindow: window,
	createEl: make,
	createDiv: (o?: Info | string, on?: (el: HTMLElement) => void) => make("div", o, on),
	createSpan: (o?: Info | string, on?: (el: HTMLElement) => void) => make("span", o, on),
	createFragment: (on?: (f: DocumentFragment) => void) => {
		const f = document.createDocumentFragment();
		on?.(f);
		return f;
	},
});
