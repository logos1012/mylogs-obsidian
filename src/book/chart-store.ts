/** 도표 — the book's findings and chart records, `{project}/99 작업실/도표 자료.md`. */

import type { App } from "obsidian";
import { CHART_DATA_PATH, type ChartData, parseChartData, serialiseChartData } from "./chart-model.ts";
import { readNote, updateNote } from "./illust-store.ts";

export const readChartData = (app: App, folder: string): Promise<ChartData> => readNote(app, folder, CHART_DATA_PATH, parseChartData);

export const updateChartData = (app: App, folder: string, change: (d: ChartData) => ChartData): Promise<ChartData> => updateNote(app, folder, CHART_DATA_PATH, parseChartData, serialiseChartData, change);
