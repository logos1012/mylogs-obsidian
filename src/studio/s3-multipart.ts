/**
 * S3 multipart upload of one private object, for files too big to send (or hold) in one piece.
 *
 * Only `File.slice` pieces are read, `parallel` at a time, and every try is signed again.
 * `send` cannot be interrupted, so a cancel ends the upload at once and what is still in the air is
 * cleaned up behind it: AbortMultipartUpload now, and once more when the last piece has landed
 * (S3 keeps a piece that arrives after the first one).
 */

import { s3Code } from "./model.ts";
import { headerOf, isPrivateKey, privateCall, privateSize, type S3Config, S3HttpError, type Send } from "./s3.ts";

export const PART_BYTES = 8 * 1024 * 1024;
export const MAX_PARTS = 10_000;
const RETRIES = 3;

export interface Part {
	/** From 1. */
	number: number;
	start: number;
	end: number;
}

/** 8MB pieces, bigger ones (whole MB) only when there would be more than 10,000. */
export function planParts(size: number): Part[] {
	const mb = 1024 * 1024;
	const step = Math.max(PART_BYTES, Math.ceil(size / MAX_PARTS / mb) * mb);
	return Array.from({ length: Math.ceil(size / step) }, (_, i) => ({ number: i + 1, start: i * step, end: Math.min(size, (i + 1) * step) }));
}

export class UploadCancelled extends Error {}
/** The local file could not be read (moved, changed, no permission). */
export class FileReadError extends Error {}
/** S3 put the pieces together, but the size there is not the file's (or could not be seen). */
export class SizeCheckError extends Error {
	readonly why: unknown;
	constructor(why?: unknown) {
		super("size check failed");
		this.why = why;
	}
}

/** `p`, or `UploadCancelled` as soon as `signal` fires. */
export async function orCancel<T>(signal: AbortSignal, p: Promise<T>): Promise<T> {
	let stop = () => {};
	const cancelled = new Promise<never>((_, no) => {
		stop = () => no(new UploadCancelled());
		if (signal.aborted) stop();
		else signal.addEventListener("abort", stop, { once: true });
	});
	try {
		return await Promise.race([cancelled, p]);
	} finally {
		signal.removeEventListener("abort", stop);
	}
}

/** No answer, a busy S3, or a piece that came in too slowly. */
const canRetry = (e: unknown) => !(e instanceof S3HttpError) || e.status >= 500 || e.status === 429 || /^(InternalError|SlowDown|ServiceUnavailable|RequestTimeout|NoResult)$/.test(e.code);

export interface LargeUpload {
	key: string;
	file: Pick<File, "size" | "slice">;
	contentType: string;
	/** Pieces in the air (and in memory) at once. */
	parallel: number;
	signal: AbortSignal;
	wait(ms: number): Promise<void>;
	/** Bytes S3 has taken so far. */
	progress(sent: number): void;
	/** Every piece is up. From here a cancel no longer reaches this file. */
	finishing(): void;
}

export async function putPrivateLarge(c: S3Config, send: Send, u: LargeUpload): Promise<void> {
	const { key, file, signal } = u;
	if (!isPrivateKey(key)) throw new Error("비공개 폴더의 파일이 아니에요.");
	if (signal.aborted) throw new UploadCancelled();

	// Fires on a cancel and when one piece fails for good: no new pieces, no more tries.
	const halt = new AbortController();
	const onCancel = () => halt.abort();
	signal.addEventListener("abort", onCancel, { once: true });
	const retry = async <T>(job: (n: number) => Promise<T>): Promise<T> => {
		for (let n = 1; ; n++) {
			try {
				return await job(n);
			} catch (e) {
				if (n > RETRIES || !canRetry(e) || halt.signal.aborted) throw e;
				await u.wait(1000 * 2 ** (n - 1));
				if (halt.signal.aborted) throw e;
			}
		}
	};

	const starting = retry(async () => {
		const r = await privateCall(c, send, "POST", key, { query: { uploads: "" }, contentType: u.contentType });
		const id = /<UploadId>\s*([^<\s]+)\s*<\/UploadId>/.exec(r.text)?.[1];
		if (!id) throw new S3HttpError(r.status, s3Code(r.text) || "NoResult");
		return id;
	});
	/** Best effort: a missing s3:AbortMultipartUpload permission must not change how the upload ends. */
	const abort = async () => {
		try {
			await privateCall(c, send, "DELETE", key, { query: { uploadId: await starting } });
		} catch {
			// The pieces stay until a bucket lifecycle rule removes them.
		}
	};

	const parts = planParts(file.size);
	const etags: string[] = [];
	let next = 0;
	let sent = 0;
	let failure: { e: unknown } | null = null;
	const worker = async (uploadId: string) => {
		while (next < parts.length && !halt.signal.aborted) {
			const p = parts[next++];
			const body = await file.slice(p.start, p.end).arrayBuffer().catch(() => null);
			if (body?.byteLength !== p.end - p.start) throw new FileReadError();
			if (halt.signal.aborted) return;
			etags[p.number - 1] = await retry(async () => {
				const r = await privateCall(c, send, "PUT", key, { query: { partNumber: String(p.number), uploadId }, body });
				const etag = headerOf(r.headers, "etag");
				if (!etag) throw new S3HttpError(r.status, "NoETag");
				return etag;
			});
			sent += body.byteLength;
			if (!halt.signal.aborted) u.progress(sent);
		}
	};

	let workers: Promise<unknown> = Promise.resolve();
	try {
		const uploadId = await orCancel(signal, starting);
		const lanes = Math.max(1, Math.min(u.parallel, parts.length));
		workers = Promise.all(Array.from({ length: lanes }, () => worker(uploadId).catch((e: unknown) => {
			failure ??= { e };
			halt.abort();
		})));
		await orCancel(signal, workers);
		if (signal.aborted) throw new UploadCancelled();
		if (failure) throw (failure as { e: unknown }).e;
		signal.removeEventListener("abort", onCancel);
		u.finishing();
		await retry((n) => complete(c, send, key, uploadId, etags, n));
	} catch (e) {
		halt.abort();
		if (e instanceof UploadCancelled) void abort().then(() => workers).then(abort);
		else {
			await workers;
			await abort();
		}
		throw e;
	} finally {
		signal.removeEventListener("abort", onCancel);
	}

	let size: number | null;
	try {
		size = await retry(() => privateSize(c, send, key));
	} catch (e) {
		throw new SizeCheckError(e);
	}
	if (size !== file.size) throw new SizeCheckError();
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** S3 may answer 200 first and put the error in the body, so the body decides. */
async function complete(c: S3Config, send: Send, key: string, uploadId: string, etags: string[], n: number): Promise<void> {
	const text = `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${etags.map((t, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${xml(t)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
	const body = new TextEncoder().encode(text).slice().buffer;
	try {
		const r = await privateCall(c, send, "POST", key, { query: { uploadId }, body, contentType: "application/xml" });
		if (/<Error[\s>]/.test(r.text)) throw new S3HttpError(r.status, s3Code(r.text) || "Error");
		if (!/<CompleteMultipartUploadResult[\s>]/.test(r.text)) throw new S3HttpError(r.status, "NoResult");
	} catch (e) {
		// An earlier try got through and only its answer was lost. The size check that follows decides.
		if (n > 1 && e instanceof S3HttpError && e.code === "NoSuchUpload") return;
		throw e;
	}
}
