import type { Project } from "./model.ts";
import { milestoneKind, validMilestoneDate } from "./milestones.ts";

/** Derived markers, never task rows. No writes and no progress side effects. */
export interface MilestoneMarker {
	projectId: string; projectPath: string; projectTitle: string;
	source?: string; line: number; title: string; date: string; done: boolean; archived: boolean;
	/** The project's 개인 / 회사. */
	scope?: string;
	/** A 성과 지표 (`(kind:: 성과)`), not a 마일스톤 that 할 일 lead to. */
	metric?: boolean;
}
export function milestoneMarkers(projects: Project[]): MilestoneMarker[] {
	return projects.flatMap(p => (p.milestones ?? []).filter(m => m.due && validMilestoneDate(m.due) && !m.dueIssue).map(m => ({
		source: p.milestoneSource, projectId: p.id, projectPath: p.path, projectTitle: p.title, line: m.line, title: m.text, date: m.due!, done: m.done, archived: p.archived, scope: p.scope, metric: milestoneKind(m) === "metric",
	}))).sort((a, b) => a.date.localeCompare(b.date) || a.projectTitle.localeCompare(b.projectTitle, "ko") || a.line - b.line);
}
export function markerState(m: MilestoneMarker, today: string): "archived" | "done" | "overdue" | "planned" {
	return m.archived ? "archived" : m.done ? "done" : m.date < today ? "overdue" : "planned";
}
