/**
 * 「플러그인 렌더 페이지 경로 복사」 (2026-12-04 사용자 요청): 지금 보고 있는 MyLogs 화면이
 * 그리는 md 파일의 볼트 경로를 클립보드에 복사한다. AI에게 "어느 화면을 보고 있다"고 설명하는 대신
 * 경로를 붙여 넣으려는 것. 단축키는 Obsidian 설정 → 단축키에서 사용자가 정한다(기본 단축키 없음).
 *
 * 화면마다 `renderedPaths()`로 지금 그리는 파일을 알려 준다. 첫 번째가 그 화면 자체,
 * 목록 화면처럼 파일 하나가 아니면 그 원본 폴더.
 */
import { FileView, Notice, type App, type Plugin, type View, type WorkspaceLeaf } from "obsidian";

export interface RenderedPathSource {
	renderedPaths(): string[];
}

export const hasRenderedPaths = (v: unknown): v is RenderedPathSource =>
	!!v && typeof (v as Partial<RenderedPathSource>).renderedPaths === "function";

/** Paths a view shows: a MyLogs view says so itself; a plain note view shows its file. */
export function pathsOfView(view: View | null | undefined): string[] {
	if (!view) return [];
	if (hasRenderedPaths(view)) return cleanPaths(view.renderedPaths());
	if (view instanceof FileView && view.file) return [view.file.path];
	return [];
}

export function cleanPaths(paths: (string | null | undefined)[]): string[] {
	const out: string[] = [];
	for (const p of paths) {
		const t = (p ?? "").trim().replace(/^\/+/, "");
		if (t && !out.includes(t)) out.push(t);
	}
	return out;
}

/** The leaf the hotkey is about: the focused one, or — when focus is in a view with no file (a sidebar chat like Claudian · 루미) — the last main-area page. */
function targetPaths(app: App): string[] {
	const ws = app.workspace;
	const focused = (ws as unknown as { activeLeaf?: WorkspaceLeaf | null }).activeLeaf ?? null;
	const own = pathsOfView(focused?.view);
	if (own.length) return own;
	return pathsOfView(ws.getMostRecentLeaf(ws.rootSplit)?.view);
}

export async function copyRenderedPath(app: App): Promise<void> {
	const paths = targetPaths(app);
	if (!paths.length) {
		new Notice("이 화면에는 연결된 md 파일이 없어요.");
		return;
	}
	try {
		await navigator.clipboard.writeText(paths.join("\n"));
	} catch (e) {
		new Notice(`복사하지 못했어요: ${e instanceof Error ? e.message : String(e)}`, 8000);
		return;
	}
	const missing = (p: string) => (app.vault.getAbstractFileByPath(p) ? "" : " (아직 없는 파일)");
	new Notice(`경로를 복사했어요\n${paths.map((p) => p + missing(p)).join("\n")}`, 4000);
}

export function registerCopyRenderedPath(plugin: Plugin): void {
	plugin.addCommand({
		id: "copy-rendered-path",
		name: "플러그인 렌더 페이지 경로 복사",
		callback: () => void copyRenderedPath(plugin.app),
	});
}
