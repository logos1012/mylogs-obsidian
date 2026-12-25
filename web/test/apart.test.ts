import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

test("떼어 낼 수 있다: 플러그인은 web/을 모른다", () => {
	for (const f of [...walk(join(root, "src")), join(root, "esbuild.config.mjs")]) assert.doesNotMatch(readFileSync(f, "utf8"), /(from|import\()\s*["'][./]*\/web\/|["'](\.\/)?web\//, f);
});

test("저장소에 주인도 열쇠도 주소도 없다", () => {
	for (const f of walk(join(root, "web")).filter((f) => !f.includes("/dist/") && /\.(ts|mjs|sh|md|html|css|js|webmanifest)$/.test(f))) assert.doesNotMatch(readFileSync(f, "utf8"), /[\w.]+@(?!example\.test)[\w-]+\.(com|net|kr)|AKIA[0-9A-Z]{12}|tail[0-9a-f]{6}\.ts\.net|sk-ant-[a-z0-9]/, f);
});
