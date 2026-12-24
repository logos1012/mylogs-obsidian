/** 설정 › 「아침 시작」. */

import { Setting } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { clampPages, clampMinutes, DEFAULT_MORNING, moveStep, PART_OF, parseClock } from "./model.ts";
import { T } from "./strings.ts";

export function renderMorningSettings(el: HTMLElement, plugin: MyLogsPlugin): void {
	new Setting(el).setName(T.title).setHeading();
	const box = el.createDiv({ cls: "mlmo-set" });
	const draw = () => {
		box.empty();
		const m = plugin.settings.morning;
		const save = async (redraw = false) => {
			await plugin.saveSettingsQuiet();
			if (redraw) draw();
		};
		new Setting(box)
			.setName("그날 처음 열 때 저절로 띄우기")
			.setDesc("하루에 한 번만 떠요. 글을 쓰는 중이거나 휴대폰이면 화면을 덮지 않고 알림으로만 알려요.")
			.addToggle((t) =>
				t.setValue(m.auto).onChange((v) => {
					plugin.settings.morning.auto = v;
					void save();
				}),
			);
		new Setting(box)
			.setName("시작 시각")
			.setDesc("이 시각 전에는 저절로 뜨지 않아요.")
			.addText((t) => {
				t.inputEl.type = "time";
				t.setValue(m.startAt.padStart(5, "0")).onChange((v) => {
					if (parseClock(v) === null) return;
					plugin.settings.morning.startAt = v;
					void save();
				});
			});

		for (const part of [1, 2] as const) {
			new Setting(box).setName(T.parts[part]).setDesc(part === 1 ? "보고 넘기는 단계예요. 「15분 판」은 여기까지만 해요." : "직접 하는 단계예요.").setClass("mlmo-set-part");
			const rows = m.steps.filter((s) => PART_OF[s.id] === part);
			rows.forEach((s, i) => {
				const row = new Setting(box).setName(T.steps[s.id]).setClass("mlmo-set-step");
				const days = row.controlEl.createDiv({ cls: "mlmo-set-days", attr: { role: "group", "aria-label": `${T.steps[s.id]} 요일` } });
				T.dayNames.forEach((name, d) => {
					const b = days.createEl("button", { text: name, attr: { type: "button", "aria-pressed": String(s.days.includes(d)) } });
					b.toggleClass("is-on", s.days.includes(d));
					b.addEventListener("click", () => {
						s.days = s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d].sort();
						b.toggleClass("is-on", s.days.includes(d));
						b.setAttr("aria-pressed", String(s.days.includes(d)));
						void save();
					});
				});
				row.addText((t) => {
					t.inputEl.type = "number";
					t.inputEl.min = "1";
					t.inputEl.max = "180";
					t.inputEl.setAttr("aria-label", `${T.steps[s.id]} 분`);
					t.setValue(String(s.minutes)).onChange((v) => {
						s.minutes = clampMinutes(v, s.minutes);
						void save();
					});
				});
				row.controlEl.createSpan({ cls: "mlmo-set-min", text: "분" });
				const move = (by: -1 | 1, icon: string, word: string, off: boolean) =>
					row.addExtraButton((b) =>
						b
							.setIcon(icon)
							.setTooltip(word)
							.setDisabled(off)
							.onClick(() => {
								if (off) return;
								plugin.settings.morning.steps = moveStep(plugin.settings.morning.steps, s.id, by);
								void save(true);
							}),
					);
				move(-1, "arrow-up", "위로", i === 0);
				move(1, "arrow-down", "아래로", i === rows.length - 1);
				row.addToggle((t) =>
					t.setValue(s.on).onChange((v) => {
						s.on = v;
						void save();
					}),
				);
			});
		}

		const text = (name: string, desc: string, key: "book" | "briefFolder" | "readTitle", ph: string) =>
			new Setting(box)
				.setName(name)
				.setDesc(desc)
				.addText((t) =>
					t
						.setPlaceholder(ph)
						.setValue(m[key])
						.onChange((v) => {
							plugin.settings.morning[key] = v.trim();
							void save();
						}),
				);
		text("글쓰기에서 열 책", "프로젝트 id(P-…)를 적어요. 비워 두면 가장 최근에 고친 원고를 열어요.", "book", "비워 두기");
		text("읽는 책", "책 읽기 단계에 미리 적혀 있는 제목이에요. 그 화면에서 고쳐도 여기가 바뀌어요.", "readTitle", "책 제목");
		new Setting(box)
			.setName("하루에 읽을 쪽수")
			.setDesc("이만큼 읽으면 책 읽기 단계에 채웠다고 표시돼요.")
			.addText((t) =>
				t.setValue(String(m.readGoal)).onChange((v) => {
					plugin.settings.morning.readGoal = clampPages(v);
					void save();
				}),
			);
		new Setting(box)
			.setName("오늘 브리핑 파일 만들기")
			.setDesc("음성으로 들을 때 읽는 파일이에요. 컴퓨터에서 켜져 있는 동안 「오늘 브리핑.md」 하나를 날마다 새로 써요. AI는 쓰지 않아요.")
			.addToggle((t) =>
				t.setValue(m.briefOn).onChange((v) => {
					plugin.settings.morning.briefOn = v;
					void save();
				}),
			);
		text("브리핑 파일 폴더", "이 폴더가 볼트에 있을 때만 써요. 폴더를 새로 만들지는 않아요.", "briefFolder", DEFAULT_MORNING.briefFolder);
		new Setting(box)
			.setName("Daily Pad에 짧게 남기기")
			.setDesc("끝나면 그날 Daily Pad의 「아침 시작」 칸에 한 것과 꼭 할 일을 적어요. 다시 하면 그 칸만 고쳐요.")
			.addToggle((t) =>
				t.setValue(m.padOn).onChange((v) => {
					plugin.settings.morning.padOn = v;
					void save();
				}),
			);
		new Setting(box)
			.setName("물어보기에서 웹 찾아보기")
			.setDesc("기사와 AI가 아는 것으로 모자랄 때, 이 컴퓨터의 Aside로 웹을 찾아 읽어요. 검색어와 읽을 주소만 나가고, 읽기만 해요. Aside가 없으면 웹 없이 답해요.")
			.addToggle((t) =>
				t.setValue(m.askWeb).onChange((v) => {
					plugin.settings.morning.askWeb = v;
					void save();
				}),
			);
	};
	draw();
}
