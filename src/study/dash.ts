/**
 * Study 대시보드: 한 노트북의 전체를 한눈에 (공부 진행, 지식 체계, 소스, 내 생각, 최근 질문, 다른 글과의 연결).
 * 읽기는 소스 노트를 모두 한 번 읽어 세는 일이고, 쓰기는 두 가지뿐이다: 「내 생각」 노트 만들기와 허브의
 * `## 연결` 줄. 소스 노트의 정리본 · 원문 · 주석은 건드리지 않는다. Obsidian에 의존하지 않는다(테스트 가능).
 */

import { SOURCES_DIR, STATUS_CHECK, STATUS_DONE, type MapNode, parseSource, safeName, sectionSpans, setFmField, sourcesIn, splitFrontmatter } from "./model.ts";
import { type NotebookData, type StudyFs, freePath, join } from "./store.ts";

export const THOUGHTS_DIR = "02 노트";
export const LINKS_HEADING = "## 연결";

export interface DashSource {
	path: string;
	name: string;
	kind: string;
	status: string;
	/** The folder right under 01 자료 (the 트랙), "" at the top. */
	track: string;
	sid: string;
	speakers: string;
	level: string;
	broadcast: string;
	mins: number;
	blocks: number;
	sections: number;
	hls: number;
	asked: number;
}

export interface DashRecent {
	src: string;
	name: string;
	hid: string;
	anchor: string;
	text: string;
	q: string;
	a: string;
	date: string;
}

export interface DashThought {
	path: string;
	name: string;
	created: string;
	excerpt: string;
}

export interface DashLink {
	target: string;
	reason: string;
}

export interface DashGroup {
	title: string;
	nodes: number;
	first?: MapNode;
}

export interface DashData {
	sources: DashSource[];
	tracks: { name: string; total: number; done: number }[];
	thoughts: DashThought[];
	links: DashLink[];
	recent: DashRecent[];
	groups: DashGroup[];
	/** The 대시보드 배경 (vault path), when the hub names one. */
	cover: string | null;
	totals: { sources: number; done: number; check: number; hls: number; asked: number; mins: number; thoughts: number };
}

/** The lines of `## 세션 정보` (`- 발표: …`) as label → value. */
export function sessionInfo(body: string): Record<string, string> {
	const lines = body.split(/\r?\n/);
	const sp = sectionSpans(lines).find((s) => s.name === "세션 정보");
	const out: Record<string, string> = {};
	if (!sp) return out;
	for (let i = sp.from; i < sp.to; i++) {
		const m = /^-\s*([^:：]+)[:：]\s*(.*)$/.exec(lines[i]);
		if (m) out[m[1].trim()] = m[2].trim();
	}
	return out;
}

const trackOf = (nb: string, path: string) => {
	const rel = path.slice(join(nb, SOURCES_DIR).length + 1).split("/");
	return rel.length > 1 ? rel[0] : "";
};

const minutes = (info: Record<string, string>) => {
	const v = /영상\s*(\d+)\s*분/.exec(info["방송"] ?? "") ?? /예정\s*(\d+)\s*분/.exec(info["방송"] ?? "");
	return v ? Number(v[1]) : 0;
};

export function parseLinks(hubText: string): DashLink[] {
	const lines = hubText.split(/\r?\n/);
	const sp = sectionSpans(lines).find((s) => `## ${s.name}` === LINKS_HEADING);
	if (!sp) return [];
	const out: DashLink[] = [];
	for (let i = sp.from; i < sp.to; i++) {
		const m = /^-\s*\[\[([^\]|]+)(?:\|[^\]]*)?\]\]\s*(?:[—-]\s*(.*))?$/.exec(lines[i].trim());
		if (m) out.push({ target: m[1].trim(), reason: (m[2] ?? "").trim() });
	}
	return out;
}

export async function loadDash(fs: StudyFs, nb: NotebookData): Promise<DashData> {
	const list = sourcesIn(nb.tree);
	const sources: DashSource[] = [];
	const recent: DashRecent[] = [];
	for (const s of list) {
		let text = "";
		try {
			text = await fs.read(s.path);
		} catch {
			continue;
		}
		const note = parseSource(text);
		const info = sessionInfo(splitFrontmatter(text).body);
		sources.push({
			path: s.path,
			name: s.name,
			kind: s.kind,
			status: s.status,
			track: trackOf(nb.info.path, s.path),
			sid: (info["세션"] ?? "").split("·")[0].trim(),
			speakers: info["발표"] ?? "",
			level: (info["세션"] ?? "").split("·").slice(2).join("·").trim(),
			broadcast: info["방송"] ?? "",
			mins: minutes(info),
			blocks: note.raw.length,
			sections: note.sections.length,
			hls: note.highlights.length,
			asked: note.highlights.filter((h) => h.thread.some((t) => t.a)).length,
		});
		for (const h of note.highlights) {
			const last = [...h.thread].reverse().find((t) => t.q) ?? { q: "", a: "" };
			recent.push({ src: s.path, name: s.name, hid: h.id, anchor: h.anchor, text: h.text, q: last.q, a: last.a, date: h.date });
		}
	}
	recent.sort((a, b) => b.date.localeCompare(a.date));

	const trackNames = [...new Set(sources.map((x) => x.track))].sort((a, b) => Number(a === "리서치") - Number(b === "리서치") || a.localeCompare(b, "ko"));
	// 소스 목록도 같은 트랙 순서로
	sources.sort((a, b) => trackNames.indexOf(a.track) - trackNames.indexOf(b.track));
	const tracks = trackNames.map((name) => {
		const l = sources.filter((x) => x.track === name);
		return { name, total: l.length, done: l.filter((x) => x.status === STATUS_DONE).length };
	});

	const thoughts: DashThought[] = [];
	const tdir = join(nb.info.path, THOUGHTS_DIR);
	for (const e of await fs.under(tdir)) {
		if (e.folder || !e.path.endsWith(".md")) continue;
		let body = "";
		try {
			body = splitFrontmatter(await fs.read(e.path)).body;
		} catch {
			continue;
		}
		const excerpt = body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, "").trim()).filter((l) => l && !l.startsWith(">") && l !== "---")[1] ?? "";
		thoughts.push({ path: e.path, name: e.path.split("/").pop()!.replace(/\.md$/, ""), created: String(e.fm?.created ?? ""), excerpt: excerpt.slice(0, 120) });
	}
	thoughts.sort((a, b) => b.created.localeCompare(a.created) || a.name.localeCompare(b.name, "ko"));

	let links: DashLink[] = [];
	let cover: string | null = null;
	if (fs.exists(nb.info.hub)) {
		const hub = await fs.read(nb.info.hub);
		links = parseLinks(hub);
		const c = splitFrontmatter(hub).fm.cover;
		if (c) cover = c.includes("/") && fs.exists(c) ? c : fs.exists(join(nb.info.path, c)) ? join(nb.info.path, c) : null;
	}

	const count = (n: MapNode): number => 1 + n.children.reduce((a, c) => a + count(c), 0);
	const groups = nb.map.nodes.map((n) => ({ title: n.title, nodes: count(n) - 1, first: n.children[0] ?? n }));

	return {
		sources,
		tracks,
		thoughts,
		links,
		recent: recent.slice(0, 12),
		groups,
		cover,
		totals: {
			sources: sources.length,
			done: sources.filter((x) => x.status === STATUS_DONE).length,
			check: sources.filter((x) => x.status === STATUS_CHECK).length,
			hls: sources.reduce((a, x) => a + x.hls, 0),
			asked: sources.reduce((a, x) => a + x.asked, 0),
			mins: sources.reduce((a, x) => a + x.mins, 0),
			thoughts: thoughts.length,
		},
	};
}

// ---------------------------------------------------------------------------------------------
// writing
// ---------------------------------------------------------------------------------------------

/** 「내 생각」: a note of the user's own, in 02 노트/. It starts with a place for the question and links to the sources. */
export async function createThought(fs: StudyFs, nb: NotebookData, title: string, today: string, sources: string[] = []): Promise<string> {
	const dir = join(nb.info.path, THOUGHTS_DIR);
	if (!fs.exists(dir)) await fs.mkdir(dir);
	const path = freePath(fs, dir, safeName(title, 60), ".md");
	const links = sources.map((p) => `- [[${p.replace(/\.md$/, "").split("/").pop()}]]`);
	const text = [
		"---",
		"type: study-note",
		`notebook: ${JSON.stringify(nb.info.title)}`,
		`created: ${today}`,
		"---",
		`# ${title}`,
		"",
		"> 내가 이 주제로 생각한 것을 내 말로 적는다. (AI가 쓰지 않는 칸이에요)",
		"",
		"## 내 생각",
		"",
		"",
		"## 근거가 된 소스",
		...(links.length ? links : ["- "]),
		"",
		"## 이어서 생각할 것",
		"- ",
		"",
	].join("\n");
	await fs.write(path, text);
	return path;
}

/** `## 연결` of the hub: `- [[다른 글]] — 왜 이어지는지`. A link already there only gets its reason changed. */
export async function addLink(fs: StudyFs, hub: string, target: string, reason: string): Promise<void> {
	const name = target.replace(/\.md$/, "").split("/").pop()!;
	const line = `- [[${name}]]${reason.trim() ? ` — ${reason.trim().replace(/\n/g, " ")}` : ""}`;
	await fs.process(hub, (t) => {
		const lines = t.split("\n");
		const sp = sectionSpans(lines).find((s) => `## ${s.name}` === LINKS_HEADING);
		if (!sp) return `${t.replace(/\s*$/, "")}\n\n${LINKS_HEADING}\n${line}\n`;
		const at = lines.findIndex((l, i) => i >= sp.from && i < sp.to && new RegExp(`^-\\s*\\[\\[${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\||\\]\\])`).test(l.trim()));
		if (at >= 0) lines[at] = line;
		else {
			let end = sp.to;
			while (end > sp.from && lines[end - 1].trim() === "") end--;
			lines.splice(end, 0, line);
		}
		return lines.join("\n");
	});
}

export async function removeLink(fs: StudyFs, hub: string, target: string): Promise<void> {
	const name = target.replace(/\.md$/, "").split("/").pop()!;
	await fs.process(hub, (t) => {
		const lines = t.split("\n");
		const sp = sectionSpans(lines).find((s) => `## ${s.name}` === LINKS_HEADING);
		if (!sp) return t;
		const keep = lines.filter((l, i) => !(i >= sp.from && i < sp.to && l.trim().startsWith(`- [[${name}`)));
		return keep.join("\n");
	});
}

/** The hub's `cover:` (a path relative to the notebook, or a vault path). */
export async function setCover(fs: StudyFs, hub: string, rel: string): Promise<void> {
	await fs.process(hub, (t) => setFmField(t, "cover", rel));
}
