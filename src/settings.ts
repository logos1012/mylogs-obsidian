import { App, PluginSettingTab, Setting } from "obsidian";
import type MyLogsPlugin from "./main.ts";
import { type AskDay, mergeAsks } from "./morning/ask.ts";
import { DEFAULT_MORNING, mergeMorning, type MorningDay, type MorningSettings } from "./morning/model.ts";
import { renderMorningSettings } from "./morning/settings.ts";
import { asSideMode, type SideMode } from "./side.ts";
import { DEFAULT_S3_PREFIX, migrateS3Prefix } from "./studio/s3.ts";
import { renderStudioSettings } from "./studio/settings.ts";
import { DEFAULT_API_MODEL } from "./study/api-engine.ts";
import { loadApiKey, saveApiKey } from "./study/api-key.ts";

export interface SectionNames {
	pending: string;
	today: string;
	/** Daily Pad 「회사 할 일」 (2026-10-28; `today` is 「개인 할 일」). */
	work: string;
	/** 「메모」 is the 개인 memo (no marker = 개인); 「회사 메모」 the 회사 one (2026-11-30). */
	memo: string;
	workMemo: string;
	log: string;
	refs: string;
}

export interface MyLogsSettings {
	dailyPadFolder: string;
	deskCalendarFolder: string;
	/** Pinboard view: goal notes in `<folder>/<YYYY>/`, index at `<folder>/Pinboard Index.md`. */
	pinboardFolder: string;
	/** Pinboard: show 끝난 목표 (ended Main Goals and their Subs) too. Remembered. */
	pinboardShowEnded: boolean;
	/** Pinboard view: the last chosen view, 목록 (`list`) or 전략 맵 (`map`). */
	pinboardTab: "list" | "map";
	/** Wall Calendar year files: <folder>/<YYYY>.md and <folder>/Wall Calendar Index.md. */
	wallCalendarFolder: string;
	/** Project Folders: `<folder>/<개인|회사>/<프로젝트명>/`, registry and templates in `<folder>/99 작업실/`. */
	projectFoldersFolder: string;
	/** Completed projects: `<folder>/<개인|회사>/<프로젝트명>/`. */
	projectArchiveFolder: string;
	/** 회사 업무함: 건 `<folder>/<YYYY>/<접수일 제목>/`, 매주 `<folder>/매주/<이름>/`, 등록부 `<folder>/회사 업무함 Index.md`. */
	workInboxFolder: string;
	/** 개인 업무함: 회사 업무함과 같은 구조, 등록부 `<folder>/개인 업무함 Index.md`. */
	personalInboxFolder: string;
	/** The Drawer file (one file is the whole Drawer: `06 Drawer/AGENTS.md` 「3」). */
	drawerPath: string;
	/** My Life root: `<folder>/01 Daily/YYYY/YYYY-MM/`, `02 Weekly/GGGG/`, `03 Monthly/YYYY/`, `04 Yearly/`. */
	myLifePath: string;
	/** My Life view: collapsed section names per tab (daily / weekly / monthly / yearly). */
	myLifeCollapsed: Record<string, string[]>;
	/** My Life 오늘 tab: show the 「이번 주 흐름」 card (7 days' 하루 + Weekly 「이번 주 흐름」) at the top. */
	myLifeShowWeekFlow: boolean;
	/** My Life 오늘 tab: the 「이번 주 흐름」 card is folded. */
	myLifeWeekFlowCollapsed: boolean;
	/** Project workspace: open folders per project id, paths relative to the project folder (`99 작업실/10 자료`). */
	projectFolderExpanded: Record<string, string[]>;
	/** Toolbox folder: skills `<folder>/<이름>.md`, registry `<folder>/Toolbox Index.md`, template `<folder>/_Templates/스킬.md`. */
	toolboxPath: string;
	/** Diary folder: entries `<folder>/<YYYY>/<YYYY-MM>/<YYYY-MM-DD HHMM>.md`, registry `<folder>/Diary Index.md`, `_Templates/엔트리.md`, `99 작업실/`. */
	diaryPath: string;
	/** Diary view: the material pane is folded away (remembered). */
	diaryMaterialCollapsed: boolean;
	/** Shelf folder: wikis `<folder>/<위키>/wiki/`, map `<folder>/Shelf.md` (read only). */
	shelfPath: string;
	/** Study folder: notebooks `<folder>/<노트북>/` (소스 `01 자료/`, 지식 체계도 `00 지식 체계도.md`). */
	studyPath: string;
	/** Study: whether the 「글을 드래그해 보세요」 tip was closed. */
	studyTipClosed: boolean;
	/** Study: sizes the user dragged (JSON) and the source opened last. */
	studyUi: string;
	studyLastSource: string;
	/** Shelf 읽기 화면: the note read last (이어 읽기). */
	shelfLastRead: string;
	/** Shelf 읽기 화면: 자동 (follows Obsidian) · 종이 · 밤, text size 0–2, 목차 / 정보 panels. */
	shelfReaderTheme: "auto" | "paper" | "night";
	shelfReaderSize: number;
	shelfReaderToc: boolean;
	shelfReaderInfo: boolean;
	/** 넘김: 책장 (page curl) or 밀기 (slide). */
	shelfReaderFlip: "curl" | "slide";
	/** Flywheel folder: `<folder>/Flywheel.md` (read only; its `status:: 사용` elements open each new Daily Pad). */
	flywheelPath: string;
	/** Vision Board folder: `<folder>/Vision Board.md` (cards + 확언), images in `<folder>/images/`. */
	visionBoardPath: string;
	sections: SectionNames;
	/** 개인 / 회사 / 전체: what Pinboard · Wall · Desk · Projects show, and the side of new lines (set by hand, remembered). */
	sideMode: SideMode;
	/** Tabs of the top bar that are off unless asked for (2026-12-25: 「미디어 탭, 스터디 탭은 없어도 될 것 같아」). */
	navTabs: { study: boolean; media: boolean };
	/** Show `#test` markers on test data. */
	showTestMarkers: boolean;
	/** Desk Calendar: hide 완료 · 옮김 · 놓아줌 lines (screen only; remembered). */
	deskHideClosed: boolean;
	/** Desk Calendar: list 인박스 lines already put in a week (`→ Wnn`) or on a day in the month 인박스 too (screen only; remembered). Off = hidden. */
	deskShowAssignedInbox: boolean;
	/** Project Folders: hide done tasks in 「할 일·일정」 (screen only; remembered). On by default. */
	projectScheduleHideDone: boolean;
	/** Wall Calendar: which kinds a month shows — milestones ◆, events, tasks (Desk 인박스 · 주 · 날 tasks included). Remembered. */
	wallShow: { milestone: boolean; event: boolean; task: boolean };
	/** Wall Calendar: hide months already past (remembered). */
	wallHidePast: boolean;
	/** Wall Calendar 보기 (2026-11-30): 「로드맵」 (프로젝트 행 × 달 열) or 「달력」 (달 카드, 안은 프로젝트별 묶음). Remembered. */
	wallLayout: "roadmap" | "months";
	/** Wall Calendar: hide 완료 (done tasks, achieved milestones, done Desk tasks). Remembered. */
	wallHideDone: boolean;
	/** Daily Pad: show the 시간표 (hour grid, 2026-11-30). Remembered. */
	padShowTimeline: boolean;
	/** Desk month view: show past weeks of the current month unfolded (off = folded to one line, 2026-11-30). */
	deskShowPastWeeks: boolean;
	/** Desk Calendar: show 일정 (timed lines and #행사) — the 「일정」 toggle (screen only; remembered). */
	deskShowEvents: boolean;
	/** Desk month level (phone 흐름 · 달력): show every task, not only milestones · events · #마감 (remembered). */
	deskShowTasks: boolean;
	/** 루미 (desktop AI): which local agent runs — the user's own Claude Code or Codex login. */
	lumiEngine: "claude" | "codex";
	/** Full path to the `claude` / `codex` executable ("" = look in the usual places). */
	lumiClaudePath: string;
	lumiCodexPath: string;
	/** Model override ("" = the engine's default). */
	lumiClaudeModel: string;
	lumiCodexModel: string;
	/** 「참고자료 AI 자동 정리」: a part of each new file goes to the AI of `lumiEngine` (or the other one). 개인 / 회사 apart. */
	materialsAiPersonal: boolean;
	materialsAiWork: boolean;
	/** Study chat on the Claude API (phone · tablet, or a desktop without 루미): model id ("" = default). The key is per device (local storage). */
	studyApiModel: string;
	/** 루미 tabs open in the panel (restored on start); a tab's turns live in its session file. */
	lumiTabs: { id: string; title: string; engine: "claude" | "codex"; model: string; path: string | null; engineSession: string | null }[];
	lumiActiveTab: string;
	autosaveDelayMs: number;
	/** 옛 콘텐츠 스튜디오 「글감」 후보 화면 (v5에서 뺌). Kept so saved settings load as they are. */
	studioDismissed: string[];
	/** 옛 「글감」 후보 기간. Unused since v5 (no automatic scanning). */
	studioDays: number;
	/** 콘텐츠 스튜디오 「채널로」: post id → hash of the text the AI wrote, to warn before overwriting a post the user edited. Newest last, capped. */
	studioAiHash: Record<string, string>;
	/** 콘텐츠 스튜디오 connections that are not secret (keys, webhook addresses, and x-studio-key stay in this device's local storage). */
	studio: { s3Bucket: string; s3Region: string; s3Prefix: string };
	/** Higgsfield CLI (a node script): 프로젝트 대표 이미지 그리기. */
	higgsfieldPath: string;
	/** 책 「도표」: the Aside account to search with (`u1`), "" for the CLI's own default. */
	asideAccount: string;
	/** 「아침 시작」: steps, start time, where it writes. */
	morning: MorningSettings;
	/** 「아침 시작」: what was done, by day; days older than a month are dropped. */
	morningDays: Record<string, MorningDay>;
	/** Questions asked about the news of one day, with their answers (`./morning/ask.ts`). */
	morningAsks: AskDay;
}

const DEFAULT_HIGGSFIELD = "/opt/homebrew/bin/higgsfield";

export const DEFAULT_SETTINGS: MyLogsSettings = {
	dailyPadFolder: "04 Daily Pad",
	deskCalendarFolder: "03 Desk Calendar",
	pinboardFolder: "01 Pinboard",
	pinboardTab: "list",
	pinboardShowEnded: false,
	wallCalendarFolder: "02 Wall Calendar",
	projectFoldersFolder: "05 Project Folders",
	projectArchiveFolder: "10 Archive Box/Projects",
	workInboxFolder: "05 Project Folders/회사 업무함",
	personalInboxFolder: "05 Project Folders/개인 업무함",
	drawerPath: "06 Drawer/Drawer.md",
	myLifePath: "08 My Life",
	myLifeCollapsed: {},
	myLifeShowWeekFlow: true,
	myLifeWeekFlowCollapsed: false,
	projectFolderExpanded: {},
	toolboxPath: "11 Toolbox",
	diaryPath: "09 Diary",
	diaryMaterialCollapsed: false,
	shelfPath: "07 Shelf",
	studyPath: "13 Study",
	studyTipClosed: false,
	studyUi: "",
	studyLastSource: "",
	shelfLastRead: "",
	shelfReaderTheme: "auto",
	shelfReaderSize: 1,
	shelfReaderToc: false,
	shelfReaderInfo: false,
	shelfReaderFlip: "curl",
	flywheelPath: "12 Flywheel",
	visionBoardPath: "00 Vision Board",
	sections: {
		pending: "결정 대기",
		today: "개인 할 일",
		work: "회사 할 일",
		memo: "메모",
		workMemo: "회사 메모",
		log: "로그",
		refs: "자료",
	},
	sideMode: "전체",
	navTabs: { study: false, media: false },
	showTestMarkers: true,
	deskHideClosed: false,
	deskShowAssignedInbox: false,
	projectScheduleHideDone: true,
	deskShowTasks: false,
	deskShowPastWeeks: false,
	padShowTimeline: true,
	deskShowEvents: true,
	wallShow: { milestone: true, event: true, task: true },
	wallHidePast: false,
	wallLayout: "roadmap",
	wallHideDone: false,
	lumiEngine: "claude",
	lumiClaudePath: "",
	lumiCodexPath: "",
	lumiClaudeModel: "",
	materialsAiPersonal: true,
	materialsAiWork: true,
	studyApiModel: "",
	lumiCodexModel: "",
	lumiTabs: [],
	lumiActiveTab: "",
	autosaveDelayMs: 800,
	studioDismissed: [],
	studioDays: 7,
	studioAiHash: {},
	studio: { s3Bucket: "", s3Region: "ap-northeast-2", s3Prefix: DEFAULT_S3_PREFIX },
	higgsfieldPath: DEFAULT_HIGGSFIELD,
	asideAccount: "",
	morning: DEFAULT_MORNING,
	morningDays: {},
	morningAsks: { date: "", list: [] },
};

export function mergeSettings(saved: unknown): MyLogsSettings {
	// `youtube`: settings of the old video screen (removed). Only its Higgsfield path lives on.
	const { youtube, ...s } = (saved ?? {}) as Partial<MyLogsSettings> & { youtube?: { higgsfieldPath?: unknown } | null };
	const higgsfield = s.higgsfieldPath ?? youtube?.higgsfieldPath;
	return {
		...DEFAULT_SETTINGS,
		...s,
		sections: migrateSections({ ...DEFAULT_SETTINGS.sections, ...(s.sections ?? {}) }),
		sideMode: asSideMode(s.sideMode),
		navTabs: { study: s.navTabs?.study === true, media: s.navTabs?.media === true },
		wallShow: { ...DEFAULT_SETTINGS.wallShow, ...(s.wallShow ?? {}) },
		wallLayout: s.wallLayout === "months" ? "months" : "roadmap",
		studio: {
			s3Bucket: s.studio?.s3Bucket ?? DEFAULT_SETTINGS.studio.s3Bucket,
			s3Region: s.studio?.s3Region ?? DEFAULT_SETTINGS.studio.s3Region,
			// Exact old default `studio` moves to `artifacts/studio`. Other saved prefixes stay. Airtable keys are dropped.
			s3Prefix: migrateS3Prefix(s.studio && "s3Prefix" in s.studio ? s.studio.s3Prefix : undefined),
		},
		studioAiHash: { ...(s.studioAiHash ?? {}) },
		higgsfieldPath: typeof higgsfield === "string" ? higgsfield : DEFAULT_HIGGSFIELD,
		morning: mergeMorning(s.morning),
		morningDays: { ...(s.morningDays ?? {}) },
		morningAsks: mergeAsks(s.morningAsks),
		myLifeCollapsed: { ...(s.myLifeCollapsed ?? {}) },
		projectFolderExpanded: { ...(s.projectFolderExpanded ?? {}) },
	};
}

/** Saved settings from before 2026-10-28 still name the task section 「오늘 할 일」. */
function migrateSections(x: SectionNames): SectionNames {
	return x.today === LEGACY_TODAY ? { ...x, today: DEFAULT_SETTINGS.sections.today } : x;
}

/** The task section of Daily Pads written before 2026-10-28, read as 「개인 할 일」. */
export const LEGACY_TODAY = "오늘 할 일";

/** The fixed section keys, in display and skeleton order. */
export const MAIN_SECTION_KEYS = ["today", "work", "memo", "workMemo", "log", "refs"] as const;
export type MainSectionKey = (typeof MAIN_SECTION_KEYS)[number];

export function cleanFolder(p: string): string {
	return p.trim().replace(/^\/+|\/+$/g, "");
}

export class MyLogsSettingTab extends PluginSettingTab {
	plugin: MyLogsPlugin;

	constructor(app: App, plugin: MyLogsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const s = this.plugin.settings;

		new Setting(containerEl).setName("위쪽 탭").setHeading();
		for (const [k, name] of [["study", "Study 탭 보이기"], ["media", "Media 탭 보이기"]] as const)
			new Setting(containerEl)
				.setName(name)
				.setDesc("꺼 두어도 화면은 그대로 있어요. 명령어나 왼쪽 리본 아이콘으로 열 수 있어요. 바꾼 뒤 화면을 다시 열면 보여요.")
				.addToggle((t) =>
					t.setValue(s.navTabs[k]).onChange(async (v) => {
						s.navTabs = { ...s.navTabs, [k]: v };
						await this.plugin.saveSettings();
					}),
				);

		new Setting(containerEl).setName("루미 (AI)").setHeading();
		new Setting(containerEl)
			.setName("엔진")
			.setDesc("내 구독으로 로그인된 Claude Code 또는 Codex를 데스크톱에서 실행해요. 루미 패널 위에서도 바꿀 수 있어요.")
			.addDropdown((d) =>
				d
					.addOption("claude", "Claude Code")
					.addOption("codex", "Codex")
					.setValue(s.lumiEngine)
					.onChange(async (v) => {
						s.lumiEngine = v === "codex" ? "codex" : "claude";
						await this.plugin.saveSettings();
					}),
			);
		const exe = (name: string, key: "lumiClaudePath" | "lumiCodexPath", ph: string) =>
			new Setting(containerEl)
				.setName(name)
				.setDesc("비워 두면 ~/.local/bin, /opt/homebrew/bin 등에서 찾아요.")
				.addText((t) =>
					t
						.setPlaceholder(ph)
						.setValue(s[key])
						.onChange(async (v) => {
							s[key] = v.trim();
							await this.plugin.saveSettings();
						}),
				);
		exe("claude 실행 파일 경로", "lumiClaudePath", "~/.local/bin/claude");
		exe("codex 실행 파일 경로", "lumiCodexPath", "~/.local/bin/codex");
		const model = (name: string, key: "lumiClaudeModel" | "lumiCodexModel", ph: string) =>
			new Setting(containerEl)
				.setName(name)
				.setDesc("비워 두면 엔진의 기본 모델을 써요.")
				.addText((t) =>
					t
						.setPlaceholder(ph)
						.setValue(s[key])
						.onChange(async (v) => {
							s[key] = v.trim();
							await this.plugin.saveSettings();
						}),
				);
		model("Claude 모델", "lumiClaudeModel", "예: opus, sonnet");
		model("Codex 모델", "lumiCodexModel", "예: gpt-5.5");

		new Setting(containerEl).setName("참고자료 AI 자동 정리").setHeading();
		const sorting = (name: string, desc: string, key: "materialsAiPersonal" | "materialsAiWork") =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addToggle((t) =>
					t.setValue(s[key]).onChange(async (v) => {
						s[key] = v;
						await this.plugin.saveSettings();
					}),
				);
		sorting("개인 자료", "참고자료에 파일을 넣으면 AI가 읽고 알맞은 자리에 넣어요. 이때 파일 이름과 내용 일부(글 2만 자까지, 그림은 그림 그대로), 프로젝트 이름과 한 줄 설명, 폴더 이름이 위에서 고른 AI 서비스(Claude는 Anthropic, Codex는 OpenAI)로 전송돼요. 고른 엔진이 안 되면 다른 하나로 보내요.", "materialsAiPersonal");
		sorting("회사 자료", "회사 프로젝트와 회사 업무함의 자료예요. 회사 문서 내용 일부가 외부 AI 서비스로 전송되니, 보내면 안 되는 자료가 있으면 꺼 주세요. 파일 하나만 빼려면 참고자료의 ⋯에서 「AI 없이 넣기」를 쓰세요.", "materialsAiWork");

		new Setting(containerEl).setName("Claude API (모바일 Study)").setHeading();
		new Setting(containerEl)
			.setName("Claude API 키")
			.setDesc("휴대폰·태블릿처럼 루미가 돌지 않는 곳에서 Study 채팅·주석·정리를 이 키로 해요. 키는 이 기기에만 저장되고 볼트와 동기화되지 않아요. 기기마다 한 번 넣어 주세요.")
			.addText((t) => {
				t.inputEl.type = "password";
				t.setPlaceholder("sk-ant-…")
					.setValue(loadApiKey(this.app))
					.onChange((v) => saveApiKey(this.app, v));
			});
		new Setting(containerEl)
			.setName("Claude API 모델")
			.setDesc(`비워 두면 ${DEFAULT_API_MODEL}을 써요.`)
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_API_MODEL)
					.setValue(s.studyApiModel)
					.onChange(async (v) => {
						s.studyApiModel = v.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("폴더").setHeading();
		const folder = (name: string, desc: string, key: "dailyPadFolder" | "deskCalendarFolder" | "pinboardFolder" | "wallCalendarFolder" | "projectFoldersFolder" | "projectArchiveFolder" | "workInboxFolder" | "personalInboxFolder") =>
			new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addText((t) =>
					t
						.setPlaceholder(DEFAULT_SETTINGS[key])
						.setValue(s[key])
						.onChange(async (v) => {
							s[key] = cleanFolder(v) || DEFAULT_SETTINGS[key];
							await this.plugin.saveSettings();
						}),
				);
		folder("Daily Pad 폴더", "하루 파일 위치: <폴더>/<YYYY>/<YYYY-MM-DD>.md", "dailyPadFolder");
		folder("Desk Calendar 폴더", "달 파일 위치: <폴더>/<YYYY>/<YYYY-MM>.md", "deskCalendarFolder");
		folder("Pinboard 폴더", "목표 노트 위치: <폴더>/Goals/*.md · 인덱스: <폴더>/Pinboard Index.md", "pinboardFolder");
		folder("Wall Calendar 폴더", "연도 파일 위치: <폴더>/<YYYY>.md", "wallCalendarFolder");
		folder("Project Folders 폴더", "프로젝트 위치: <폴더>/<개인|회사>/<프로젝트명>/ · 등록부·템플릿: <폴더>/99 작업실/", "projectFoldersFolder");
		folder("완료 프로젝트 보관 폴더", "완료된 프로젝트를 옮기는 곳: <폴더>/<개인|회사>/<프로젝트명>/", "projectArchiveFolder");
		folder("회사 업무함 폴더", "건 위치: <폴더>/<YYYY>/<접수일 제목>/ · 매주: <폴더>/매주/<이름>/ · 등록부: <폴더>/회사 업무함 Index.md", "workInboxFolder");
		folder("개인 업무함 폴더", "회사 업무함과 같은 구조 · 등록부: <폴더>/개인 업무함 Index.md", "personalInboxFolder");
		new Setting(containerEl)
			.setName("Higgsfield CLI 경로")
			.setDesc(`프로젝트 대표 이미지 그리기(데스크톱). 기본 ${DEFAULT_HIGGSFIELD}`)
			.addText((t) =>
				t.setValue(s.higgsfieldPath).onChange(async (v) => {
					s.higgsfieldPath = v.trim();
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Aside 계정")
			.setDesc("책 「도표」의 자료 찾기에 쓸 계정 (예: u1). 비워 두면 Aside 기본 계정을 써요.")
			.addText((t) =>
				t.setValue(s.asideAccount).onChange(async (v) => {
					s.asideAccount = /^(u\d+(:\S+)?)?$/.test(v.trim()) ? v.trim() : s.asideAccount;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Drawer 파일")
			.setDesc("보류 · 아이디어 · 프로젝트 후보와 변경 기록이 들어 있는 파일 하나")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.drawerPath)
					.setValue(s.drawerPath)
					.onChange(async (v) => {
						const p = cleanFolder(v);
						s.drawerPath = p ? (p.endsWith(".md") ? p : `${p}.md`) : DEFAULT_SETTINGS.drawerPath;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("My Life 폴더")
			.setDesc("기록 위치: <폴더>/01 Daily/<YYYY>/<YYYY-MM>/<YYYY-MM-DD>.md · 02 Weekly/<GGGG>/<GGGG-Www>.md · 03 Monthly/<YYYY>/<YYYY-MM>.md · 04 Yearly/<YYYY>.md")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.myLifePath)
					.setValue(s.myLifePath)
					.onChange(async (v) => {
						s.myLifePath = cleanFolder(v) || DEFAULT_SETTINGS.myLifePath;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("이번 주 흐름")
			.setDesc("오늘 탭 맨 위에 이번 주(월~일) 하루 요약과 Weekly 「이번 주 흐름」을 보여 줍니다.")
			.addToggle((t) =>
				t.setValue(s.myLifeShowWeekFlow).onChange(async (v) => {
					s.myLifeShowWeekFlow = v;
					await this.plugin.saveSettings();
				}),
			);
		new Setting(containerEl)
			.setName("Toolbox 폴더")
			.setDesc("스킬 파일 위치: <폴더>/<이름>.md · 등록부: <폴더>/Toolbox Index.md · 템플릿: <폴더>/_Templates/스킬.md")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.toolboxPath)
					.setValue(s.toolboxPath)
					.onChange(async (v) => {
						s.toolboxPath = cleanFolder(v) || DEFAULT_SETTINGS.toolboxPath;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("Diary 폴더")
			.setDesc("엔트리 위치: <폴더>/<YYYY>/<YYYY-MM>/<YYYY-MM-DD HHMM>.md · 등록부: <폴더>/Diary Index.md · 템플릿: <폴더>/_Templates/엔트리.md · 질문·첨부: <폴더>/99 작업실/")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.diaryPath)
					.setValue(s.diaryPath)
					.onChange(async (v) => {
						s.diaryPath = cleanFolder(v) || DEFAULT_SETTINGS.diaryPath;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("Shelf 폴더")
			.setDesc("위키 위치: <폴더>/<위키>/wiki/ · 지도: <폴더>/Shelf.md · 읽기만 함")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.shelfPath)
					.setValue(s.shelfPath)
					.onChange(async (v) => {
						s.shelfPath = cleanFolder(v) || DEFAULT_SETTINGS.shelfPath;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("Study 폴더")
			.setDesc("노트북: <폴더>/<노트북>/ · 소스 01 자료/ · 지식 체계도 00 지식 체계도.md · 원본 99 작업실/원본/")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.studyPath)
					.setValue(s.studyPath)
					.onChange(async (v) => {
						s.studyPath = cleanFolder(v) || DEFAULT_SETTINGS.studyPath;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("Flywheel 폴더")
			.setDesc("바퀴 한 장: <폴더>/Flywheel.md · 읽기만 함. status:: 사용 요소를 새 Daily Pad의 오늘 할 일 맨 위에 넣습니다")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.flywheelPath)
					.setValue(s.flywheelPath)
					.onChange(async (v) => {
						s.flywheelPath = cleanFolder(v) || DEFAULT_SETTINGS.flywheelPath;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("Vision Board 폴더")
			.setDesc("비전 카드와 확언: <폴더>/Vision Board.md · 이미지: <폴더>/images/")
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.visionBoardPath)
					.setValue(s.visionBoardPath)
					.onChange(async (v) => {
						s.visionBoardPath = cleanFolder(v) || DEFAULT_SETTINGS.visionBoardPath;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("Daily Pad 섹션 이름").setHeading();
		const section = (name: string, key: keyof SectionNames, desc?: string) => {
			const st = new Setting(containerEl).setName(name).addText((t) =>
				t
					.setPlaceholder(DEFAULT_SETTINGS.sections[key])
					.setValue(s.sections[key])
					.onChange(async (v) => {
						s.sections[key] = v.trim() || DEFAULT_SETTINGS.sections[key];
						await this.plugin.saveSettings();
					}),
			);
			if (desc) st.setDesc(desc);
		};
		section("개인 할 일", "today");
		section("회사 할 일", "work");
		section("메모 (개인)", "memo");
		section("회사 메모", "workMemo");
		section("로그", "log");
		section("자료", "refs");
		section("결정 대기", "pending", "이 섹션이 파일에 있을 때만 화면 맨 위에 보입니다.");

		renderMorningSettings(containerEl, this.plugin);
		renderStudioSettings(containerEl, this.plugin);

		new Setting(containerEl).setName("편집").setHeading();
		new Setting(containerEl)
			.setName("자동 저장 지연 (ms)")
			.setDesc("입력을 멈추고 이만큼 지나면 파일에 저장합니다.")
			.addText((t) =>
				t
					.setPlaceholder(String(DEFAULT_SETTINGS.autosaveDelayMs))
					.setValue(String(s.autosaveDelayMs))
					.onChange(async (v) => {
						const n = parseInt(v, 10);
						s.autosaveDelayMs = Number.isFinite(n) ? Math.min(Math.max(n, 150), 10000) : DEFAULT_SETTINGS.autosaveDelayMs;
						await this.plugin.saveSettings();
					}),
			);
		new Setting(containerEl)
			.setName("테스트 데이터 표시")
			.setDesc("#test 태그가 붙은 항목에 작은 표시를 붙입니다.")
			.addToggle((t) =>
				t.setValue(s.showTestMarkers).onChange(async (v) => {
					s.showTestMarkers = v;
					await this.plugin.saveSettings();
				}),
			);
	}
}
