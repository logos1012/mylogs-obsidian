/**
 * SVG made by 루미 for a 도식: checked and cleaned before it is drawn to a picture. Pure. Only plain shapes
 * and text pass: no scripts, no foreign content, no event handlers, no outside references.
 */

export interface CleanSvg {
	svg: string;
	width: number;
	height: number;
}

const MAX_BYTES = 200_000;
const FORBIDDEN = /<\s*(script|foreignObject|iframe|object|embed|audio|video|image|use|style|link|a|animate|set)\b/i;

export function cleanSvg(input: string): CleanSvg {
	let s = input.replace(/<!--[\s\S]*?-->/g, "").trim().replace(/^<\?xml[^>]*\?>\s*/i, "").replace(/<!DOCTYPE[^>]*>\s*/i, "").trim();
	if (!/^<svg\b/i.test(s) || !/<\/svg>\s*$/i.test(s)) throw new Error("SVG는 <svg …> 로 시작해서 </svg> 로 끝나야 해요.");
	if (new TextEncoder().encode(s).length > MAX_BYTES) throw new Error("SVG가 너무 커요(200KB 이하로).");
	const bad = FORBIDDEN.exec(s);
	if (bad) throw new Error(`SVG에 쓸 수 없는 요소가 있어요: <${bad[1]}>. 도형(rect, circle, path, line, polygon, text, g, defs, marker, linearGradient)만 써 주세요.`);
	if (/\son[a-z]+\s*=/i.test(s)) throw new Error("SVG에 이벤트 속성(onclick 등)은 쓸 수 없어요.");
	if (/(?:href|src)\s*=\s*["'](?!#)/i.test(s) || /url\(\s*["']?(?!#)/i.test(s.replace(/url\(\s*#/g, ""))) throw new Error("SVG에 바깥 주소(http 등)는 쓸 수 없어요. 내부 참조(#id)만 가능해요.");
	const open = /<svg\b[^>]*>/i.exec(s)![0];
	const vb = /viewBox\s*=\s*["']\s*([\d.+-]+)[\s,]+([\d.+-]+)[\s,]+([\d.+-]+)[\s,]+([\d.+-]+)\s*["']/i.exec(open);
	let width = 0;
	let height = 0;
	if (vb) {
		width = Number(vb[3]);
		height = Number(vb[4]);
	} else {
		width = Number(/\swidth\s*=\s*["']?([\d.]+)/i.exec(open)?.[1] ?? 0);
		height = Number(/\sheight\s*=\s*["']?([\d.]+)/i.exec(open)?.[1] ?? 0);
	}
	if (!(width > 50 && height > 50 && width <= 6000 && height <= 6000)) throw new Error("SVG에 viewBox(예: 0 0 1200 675)가 필요해요.");
	let head = open;
	if (!/xmlns\s*=/.test(head)) head = head.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
	head = head.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, "");
	if (!vb) head = head.replace(/>$/, ` viewBox="0 0 ${width} ${height}">`);
	s = s.replace(open, head);
	return { svg: s, width, height };
}
