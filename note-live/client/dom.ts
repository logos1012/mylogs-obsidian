export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "", more: Record<string, string> = {}): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text) e.textContent = text;
	for (const [k, v] of Object.entries(more)) e.setAttribute(k, v);
	return e;
}
/** The words of a thought: bold, marked, code and links are read, everything is put in as text. */
export function words(into: HTMLElement, text: string): void {
	into.replaceChildren();
	const plain = text.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1").replace(/!?\[([^\]]+)\]\([^)\s]*\)/g, "$1");
	for (const part of plain.split(/(\*\*[^*]+\*\*|==[^=]+==|`[^`]+`)/)) {
		if (!part) continue;
		const m = /^(\*\*|==|`)([\s\S]+)\1$/.exec(part);
		if (m) into.append(el(m[1] === "**" ? "strong" : m[1] === "==" ? "mark" : "code", "", m[2]));
		else into.append(part);
	}
}
/** The pencil. Every branch is drawn with the same one; more entries here would give each big branch its own. */
export const COLORS = ["#3c3c42"];
