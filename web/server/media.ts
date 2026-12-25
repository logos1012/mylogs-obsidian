/**
 * Pictures and sound: read from the private folder of S3 with this computer's AWS profile and passed
 * on. No signed address leaves the server. Large pictures are made smaller once and kept on disk.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { MORNING_PREFIX, NEWS_PREFIX } from "../../src/media/model.ts";
import { imageType } from "../../src/studio/private-images.ts";
import { isPrivateKey, presignGet, type S3Config } from "../../src/studio/s3.ts";

const run = promisify(execFile);
export const LISTEN_PREFIX = "private/projects/english/listen/";
/** Only what these steps show: the rooms, the day's picture, the music, pictures of the news, sound of the lessons. */
export function mediaKey(key: string): boolean {
	if (!isPrivateKey(key) || key.length > 500 || /[\u0000-\u001f\\?#]/.test(key)) return false;
	if (key.startsWith(MORNING_PREFIX)) return /^(day\/\d{4}\.jpg|room-[1-5]\.jpg|music-(morning|focus)\.m4a)$/.test(key.slice(MORNING_PREFIX.length));
	if (key.startsWith(LISTEN_PREFIX)) return /^[\w-]{11}\.m4a$/.test(key.slice(LISTEN_PREFIX.length));
	return key.startsWith(NEWS_PREFIX) && /\.(jpe?g|png|webp|gif|avif)$/i.test(key);
}

const TOO_BIG = 260_000;
const WIDE = 1290;
const KEEP_BYTES = 300_000_000;

interface Keys {
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken: string;
	until: number;
}

export class Media {
	private keys: Keys | null = null;
	private readonly dir: string;
	private readonly reading = new Map<string, Promise<{ body: Buffer; type: string }>>();
	constructor(dir: string) {
		this.dir = dir;
	}

	private async credentials(): Promise<Keys> {
		if (this.keys && this.keys.until > Date.now() + 60_000) return this.keys;
		const v = await awsKeys();
		// this signer has no place for a session token; the profile of the mini has a plain key
		if (v.SessionToken) throw new Error("the AWS profile gives temporary keys");
		return (this.keys = { accessKeyId: v.AccessKeyId, secretAccessKey: v.SecretAccessKey, sessionToken: "", until: Date.now() + 3600_000 });
	}

	/** Throws `Missing` when there is no such file. */
	get(bucket: string, region: string, key: string): Promise<{ body: Buffer; type: string }> {
		const hit = this.reading.get(key);
		if (hit) return hit;
		const p = this.read(bucket, region, key).finally(() => this.reading.delete(key));
		this.reading.set(key, p);
		return p;
	}
	private async read(bucket: string, region: string, key: string): Promise<{ body: Buffer; type: string }> {
		const name = createHash("sha256").update(`${bucket}/${key}`).digest("hex").slice(0, 40);
		const kept = await this.kept(name);
		if (kept) return kept;
		const k = await this.credentials();
		const r = await fetch(await presignGet({ bucket, region, accessKeyId: k.accessKeyId, secretAccessKey: k.secretAccessKey } as S3Config, key, { expires: 60 }), { signal: AbortSignal.timeout(30_000) }).catch(() => {
			// the error of fetch may carry the address
			throw new Error("S3 could not be reached");
		});
		if (r.status === 403) this.keys = null;
		if (r.status === 403 || r.status === 404) throw new Missing();
		if (!r.ok) throw new Error(`S3 ${r.status}`);
		const body = Buffer.from(await r.arrayBuffer());
		const type = key.endsWith(".m4a") ? "audio/mp4" : imageType(key);
		return this.keep(name, await smaller(body, type, this.dir, name));
	}
	private async kept(name: string): Promise<{ body: Buffer; type: string } | null> {
		try {
			const [body, type] = await Promise.all([readFile(join(this.dir, name)), readFile(join(this.dir, `${name}.type`), "utf8")]);
			void utimes(join(this.dir, name), new Date(), new Date()).catch(() => undefined);
			return { body, type };
		} catch {
			return null;
		}
	}
	private async keep(name: string, x: { body: Buffer; type: string }): Promise<{ body: Buffer; type: string }> {
		try {
			await mkdir(this.dir, { recursive: true, mode: 0o700 });
			await writeFile(join(this.dir, `${name}.type`), x.type);
			await writeFile(join(this.dir, `${name}.part`), x.body);
			await rename(join(this.dir, `${name}.part`), join(this.dir, name));
			void this.tidy();
		} catch {
			/* no room: read again next time */
		}
		return x;
	}
	private async tidy(): Promise<void> {
		const names = (await readdir(this.dir)).filter((n) => /^[0-9a-f]{40}$/.test(n));
		const all = (await Promise.all(names.map(async (n) => ({ n, s: await stat(join(this.dir, n)).catch(() => null) })))).filter((x) => x.s);
		let sum = all.reduce((n, x) => n + x.s!.size, 0);
		for (const x of all.sort((a, b) => a.s!.mtimeMs - b.s!.mtimeMs)) {
			if (sum <= KEEP_BYTES) return;
			await Promise.all([rm(join(this.dir, x.n), { force: true }), rm(join(this.dir, `${x.n}.type`), { force: true })]);
			sum -= x.s!.size;
		}
	}

	/** A picture of the vault (Vision Board), small enough for a phone. `at`: its path and when it changed. */
	async photo(file: string, at: string): Promise<{ body: Buffer; type: string }> {
		const name = createHash("sha256").update(at).digest("hex").slice(0, 40);
		return (await this.kept(name)) ?? this.keep(name, await smaller(await readFile(file), imageType(file), this.dir, name));
	}
}
export class Missing extends Error {}

/** `aws configure export-credentials` is only in version 2; version 1 (the mini's) gives the profile's values one by one. */
async function awsKeys(): Promise<{ AccessKeyId: string; SecretAccessKey: string; SessionToken?: string }> {
	const aws = async (...args: string[]) => (await run("aws", ["configure", ...args], { timeout: 20_000 })).stdout.trim();
	try {
		return JSON.parse(await aws("export-credentials", "--format", "process"));
	} catch {
		const get = (k: string) => aws("get", k).catch(() => "");
		const [AccessKeyId, SecretAccessKey, SessionToken] = await Promise.all([get("aws_access_key_id"), get("aws_secret_access_key"), get("aws_session_token")]);
		// said without the words of the command, which may carry a key
		if (!AccessKeyId || !SecretAccessKey) throw new Error("no AWS profile");
		return { AccessKeyId, SecretAccessKey, SessionToken };
	}
}

/** As wide as a phone shows it (`sips` of macOS). As it is when it is small already, or when that fails. */
async function smaller(body: Buffer, type: string, dir: string, name: string): Promise<{ body: Buffer; type: string }> {
	if (body.length < TOO_BIG || !/^image\/(jpeg|png|webp|heic|heif|tiff)$/.test(type)) return { body, type };
	const from = join(dir, `${name}.in`);
	const to = join(dir, `${name}.jpg`);
	try {
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await writeFile(from, body);
		const { stdout } = await run("/usr/bin/sips", ["-g", "pixelWidth", from], { timeout: 15_000 });
		const wide = Number(/pixelWidth: (\d+)/.exec(stdout)?.[1] ?? 0);
		await run("/usr/bin/sips", [...(wide > WIDE ? ["--resampleWidth", String(WIDE)] : []), "-s", "format", "jpeg", "-s", "formatOptions", "72", from, "--out", to], { timeout: 20_000 });
		const out = await readFile(to);
		return out.length && out.length < body.length ? { body: out, type: "image/jpeg" } : { body, type };
	} catch {
		return { body, type };
	} finally {
		await Promise.all([rm(from, { force: true }), rm(to, { force: true })]);
	}
}
