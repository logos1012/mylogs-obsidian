import { registerProjectRollup } from "./pinboard/project-rollup.ts";
import { debounce, Notice, Plugin, type WorkspaceLeaf } from "obsidian";
import { mergeSettings, type MyLogsSettings, MyLogsSettingTab } from "./settings.ts";
import { DailyPadView, VIEW_TYPE_DAILY_PAD } from "./view.ts";
import { PinboardView, VIEW_TYPE_PINBOARD } from "./pinboard/view.ts";
import { VIEW_TYPE_WALL_CALENDAR, WallCalendarView } from "./wall/view.ts";
import { activateDeskCalendar, refreshDeskCalendars, registerDeskCalendar } from "./desk/register.ts";
import { stopUploads } from "./projects/materials-actions.ts";
import { stopSorting } from "./projects/materials-sort.ts";
import { activateProjectFolders, refreshProjectFolders, registerProjectFolders } from "./projects/register.ts";
import { refreshDrawers, registerDrawer } from "./drawer/register.ts";
import { activateMyLife, refreshMyLife, registerMyLife } from "./mylife/register.ts";
import { refreshToolbox, registerToolbox } from "./toolbox/register.ts";
import { activateDiary, refreshDiaries, registerDiary } from "./diary/register.ts";
import { refreshFlywheel, registerFlywheel } from "./flywheel/register.ts";
import { registerPrivateImages } from "./studio/private-image-view.ts";
import type { PrivateImages } from "./studio/private-images.ts";
import { registerStudio } from "./studio/register.ts";
import { registerEnglish } from "./english/register.ts";
import { registerWriting } from "./writing/register.ts";
import { registerMindmap } from "./mindmap/register.ts";
import { registerBook } from "./book/register.ts";
import { registerShop } from "./shop/register.ts";
import { registerStudy } from "./study/register.ts";
import { refreshMedia, registerMedia } from "./media/register.ts";
import { registerCopyRenderedPath } from "./rendered-path.ts";
import { refreshShelf, registerShelf } from "./shelf/register.ts";
import { refreshVisionBoard, registerVisionBoard } from "./vision/register.ts";
import { LumiController } from "./lumi/controller.ts";
import { registerQuickMemo } from "./memo.ts";
import { type MorningController, registerMorning } from "./morning/register.ts";
import { addDays as addDaysIso } from "./parser.ts";
import { WorkInboxStore } from "./work-inbox/store.ts";
import { setWorkInboxService } from "./work-inbox/badge.ts";
import { changeRequestStatus, type StatusOptions, type StatusResult } from "./work-inbox/actions.ts";
import { todayIsoLocal } from "./desk/model.ts";
import type { SideMode } from "./side.ts";
import { syncSideSwitches } from "./ui/nav.ts";
import { registerLumi } from "./lumi/register.ts";

/*
 * MyLogs — Daily Pad, Pinboard, Wall Calendar, Desk Calendar, Project Folders, Drawer, My Life, Toolbox, Diary views.
 *
 * Desk Calendar view (`mylogs-desk-calendar`, drag & drop allocation): src/desk/.
 * Project Folders view (`mylogs-project-folders`, 업무함 / 프로젝트 / list / 완료 타임라인): src/projects/.
 * Drawer view (`mylogs-drawer`, 후보 띠 / 세 열 / 꺼내기·놓아주기 dock): src/drawer/.
 * My Life view (`mylogs-my-life`, 날짜 + 오늘/이번 주/이번 달/올해 탭, read-only but 사용자 한마디): src/mylife/.
 * Toolbox view (`mylogs-toolbox`, 스킬 등록부 표 / 상태 토글 / 폐기 / 실행 요청 / 새 스킬 / 수정): src/toolbox/.
 * Diary view (`mylogs-diary`, Day One식 타임라인 / 에디터 / 재료 패널, 오늘 쓰기, 캘린더, 등록부): src/diary/.
 *
 * Still out of scope (see the vault's `MyLogs Plugin 계획.md`):
 * TODO(계획 §9 「뒤로 뺀 것」): Diary Day One JSON import, map, media grid, weather auto-fill.
 * TODO(Toolbox AGENTS 「4-3」「4-4」): running skills and registering cron (Hermes does that); the plugin only queues 「실행 요청」 lines.
 * TODO(Toolbox AGENTS 「4-5」): move 폐기 files to `10 Archive Box/Closed/` once that format is decided (now the file stays in place).
 * TODO(My Life AGENTS 「4」): writing or regenerating My Life files (Hermes does that); index editing; Weekly/Monthly charts.
 * Shelf view (`mylogs-shelf`, 책장: 칸 = 위키, 책 = 도메인, read only): src/shelf/.
 * Media view (`mylogs-media`, S3 파일을 볼트 노트와 합쳐 보기, read only, 삭제 없음): src/media/.
 * Vision Board view (`mylogs-vision-board`, 계획 「Vision Board」: 비전 카드 덱 → 확언 끝까지 읽기 → Flywheel 수행 표): src/vision/.
 * Flywheel view (`mylogs-flywheel`, 계획 「10-1」: 오늘 체크 / 최근 4주 / 바퀴 카드 / 요소 추가): src/flywheel/.
 * Daily Pad 결정 대기 (계획 §4 「못 한 일 버튼」): src/pending/. Desk Calendar 날짜 칸의 못 한 일: src/desk/.
 * Shared UI: top navigation (src/ui/nav.ts), hidden help (src/ui/tip.ts), item detail popover (src/ui/popover.ts).
 * TODO(계획 「기본 방침」 5, 「결정할 것」 1): index updates (Daily Pad Index.md, Desk Calendar Index.md).
 * TODO(계획 §6 「후보」): Drawer 「프로젝트 후보」 in the Project Folders 후보 column (separate task).
 * TODO(계획 §7 「뒤로 뺀 것」, Drawer AGENTS 「4-6」): 월간 리뷰 모드 (꺼내기 / 두기 / 놓아주기 per card, departed lines deleted, 50개 초과 warning).
 * TODO(계획 §7 「뒤로 뺀 것」): 조건 충족 auto-detection from Pinboard goal `status` (the when:: chip only links to the goal for now).
 * TODO(계획 §6 「새 프로젝트」): cover image generation (「대표 이미지 프롬프트」; integration undecided).
 * TODO(AGENTS 「3-2」 5): link Pinboard Sub Goals (goals ↔ projects/project_ids) when creating a project.
 * TODO(계획 「기본 방침」 8): move UI strings into translation files (i18n).
 */
export default class MyLogsPlugin extends Plugin {
	settings!: MyLogsSettings;
	/** 루미 (desktop AI): the conversation, shared by the button and the panel. */
	lumi!: LumiController;
	/** 회사 업무함: notes, files and the calendar lines with `(request::)` (`./work-inbox/`). */
	workInbox!: WorkInboxStore;

	/** Private S3 pictures (일기 · 책 쓰기 · 노트): this device's box and the uploads (`./studio/private-images.ts`). */
	privateImages!: PrivateImages;

	/** 「아침 시작」 (`./morning/`). */
	morning!: MorningController;

	private refreshViews = debounce(
		() => {
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DAILY_PAD)) {
				const v = leaf.view;
				if (v instanceof DailyPadView) void v.refreshAll();
			}
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_PINBOARD)) {
				const v = leaf.view;
				if (v instanceof PinboardView) void v.refresh();
			}
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_WALL_CALENDAR)) {
				const v = leaf.view;
				if (v instanceof WallCalendarView) void v.refreshAll();
			}
			refreshDeskCalendars(this);
			refreshProjectFolders(this);
			refreshDrawers(this);
			refreshMyLife(this);
			refreshToolbox(this);
			refreshDiaries(this);
			refreshFlywheel(this);
			refreshShelf(this);
			refreshVisionBoard(this);
			refreshMedia(this);
		},
		600,
		true,
	);

	async onload(): Promise<void> {
		await this.loadSettings();
		this.lumi = new LumiController(this);
		this.workInbox = new WorkInboxStore(this);
		setWorkInboxService({ store: this.workInbox, open: (id) => void this.openWorkRequest(id), today: todayIsoLocal });
		this.register(() => setWorkInboxService(null));
		this.register(() => stopUploads(this.app));
		this.register(() => stopSorting(this.app));
		const forget = (path: string) => this.workInbox.invalidate(path);
		this.registerEvent(this.app.vault.on("modify", (f) => forget(f.path)));
		this.registerEvent(this.app.vault.on("create", (f) => forget(f.path)));
		this.registerEvent(this.app.vault.on("delete", (f) => forget(f.path)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => { forget(f.path); forget(old); }));
		this.privateImages = registerPrivateImages(this);
		registerProjectRollup(this);
		registerQuickMemo(this);

		this.registerView(VIEW_TYPE_DAILY_PAD, (leaf: WorkspaceLeaf) => new DailyPadView(leaf, this));

		this.addRibbonIcon("notebook-pen", "Daily Pad 열기", () => void this.activateDailyPad());

		this.addCommand({
			id: "open-daily-pad",
			name: "Daily Pad 열기",
			callback: () => void this.activateDailyPad(),
		});

		this.registerView(VIEW_TYPE_PINBOARD, (leaf: WorkspaceLeaf) => new PinboardView(leaf, this));
		this.addRibbonIcon("target", "Pinboard 열기", () => void this.activatePinboard());
		this.addCommand({
			id: "open-pinboard",
			name: "Pinboard 열기",
			callback: () => void this.activatePinboard(),
		});

		this.registerView(VIEW_TYPE_WALL_CALENDAR, (leaf: WorkspaceLeaf) => new WallCalendarView(leaf, this));
		this.addRibbonIcon("calendar-range", "Wall Calendar 열기", () => void this.activateView(VIEW_TYPE_WALL_CALENDAR));
		this.addCommand({
			id: "open-wall-calendar",
			name: "Wall Calendar 열기",
			callback: () => void this.activateView(VIEW_TYPE_WALL_CALENDAR),
		});
		registerDeskCalendar(this);
		registerProjectFolders(this);
		registerDrawer(this);
		registerMyLife(this);
		registerToolbox(this);
		registerDiary(this);
		registerFlywheel(this);
		registerStudio(this);
		registerEnglish(this);
		registerWriting(this);
		registerMindmap(this);
		registerBook(this);
		registerShop(this);
		registerStudy(this);
		registerMedia(this);
		registerCopyRenderedPath(this);
		registerShelf(this);
		registerVisionBoard(this);
		registerLumi(this);
		this.morning = registerMorning(this);

		this.addSettingTab(new MyLogsSettingTab(this.app, this));
		// The old video screen is gone (the Mac app took over): a tab saved with it would stay as an empty one.
		this.app.workspace.onLayoutReady(() => this.app.workspace.detachLeavesOfType("mylogs-wakeupjake-studio"));
	}

	async activateDailyPad(): Promise<void> {
		await this.activateView(VIEW_TYPE_DAILY_PAD);
	}

	/** Daily Pad on a given date (My Life ↔ Daily Pad cross-navigation). */
	async openDailyPadAt(date: string): Promise<void> {
		await this.activateDailyPad();
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_DAILY_PAD)[0];
		if (leaf?.view instanceof DailyPadView) await leaf.view.goTo(date);
	}

	/** My Life on a given date (its 오늘 tab). */
	async activateMyLife(date?: string): Promise<void> {
		await activateMyLife(this, date);
	}

	/** The Diary view (My Life header button, Daily Pad). */
	async activateDiary(): Promise<void> {
		await activateDiary(this);
	}

	async activatePinboard(): Promise<void> {
		await this.activateView(VIEW_TYPE_PINBOARD);
	}

	async openDeskMonth(month: string): Promise<void> {
		await activateDeskCalendar(this, month);
	}

	/** Desk 주 보기 at the week of `monday`. */
	async openDeskWeek(monday: string): Promise<void> {
		await activateDeskCalendar(this, addDaysIso(monday, 3).slice(0, 7));
		const v = this.app.workspace.getLeavesOfType("mylogs-desk-calendar")[0]?.view as { openWeekAt?: (m: string) => void } | undefined;
		v?.openWeekAt?.(monday);
	}

	async openProjectAt(idOrPath: string): Promise<void> {
		const view = await activateProjectFolders(this);
		await view?.openProject(idOrPath);
	}

	/** 회사 업무함 건 화면 (달력 줄의 업무함 배지, 루미 `work_request_open`). */
	async openWorkRequest(id: string): Promise<boolean> {
		const view = await activateProjectFolders(this);
		return (await view?.openRequest(id)) ?? false;
	}

	/** 회사 업무함 상태 바꾸기 — 건 화면의 상태 고르기와 같은 코드 (스크립트 · 점검용 진입점). */
	async changeWorkRequestStatus(id: string, status: string, o: StatusOptions = {}): Promise<StatusResult> {
		return changeRequestStatus(this, this.workInbox, id, status, o);
	}

	async openPinboardGoal(id: string): Promise<void> {
		await this.activatePinboard();
		const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_PINBOARD)[0]?.view;
		if (view instanceof PinboardView) {
			if (!await view.openGoalAt(id)) new Notice("목표를 찾을 수 없거나 편집 중이에요. Pinboard를 확인해 주세요.");
		}
	}

	async activateView(type: string): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(type)[0];
		if (!leaf) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({ type, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	async loadSettings(): Promise<void> {
		this.settings = mergeSettings(await this.loadData());
	}

	/** 개인 / 회사 / 전체 (by hand only): every open view's switch and band follow, the views reload. */
	async setSideMode(m: SideMode): Promise<void> {
		if (this.settings.sideMode === m) return;
		this.settings.sideMode = m;
		syncSideSwitches(this.app, m);
		await this.saveSettings();
	}

	/** Save a per-view display choice without reloading every view (the view re-renders itself). */
	async saveSettingsQuiet(): Promise<void> {
		await this.saveData(this.settings);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.workInbox?.invalidateAll();
		this.refreshViews();
	}
}
