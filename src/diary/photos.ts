/**
 * 일기 사진 — a new picture goes to `private/projects/diary/` in S3 and the entry keeps `![사진](s3://…)`.
 *
 * Neither the entry's title nor the file's name is in the key. Nothing is written to the vault, also
 * not when the upload fails: the picture then waits in this device's box (`../studio/private-images.ts`).
 * Pictures already under `99 작업실/첨부/` are read as before (`./actions.ts`).
 */

import { imageType, MAX_PHOTO_BYTES, missingS3, ownLink, PhotoError, PRIVATE_IMAGES, type PrivateImages, s3Link } from "../studio/private-images.ts";
import type { S3Config } from "../studio/s3.ts";
import { embedsOf } from "./model.ts";

const EXT = /^(png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|tiff?)$/;
/** Many screens (every Chromium) can't draw these. */
const RARE = /^(heic|heif|tiff?)$/;

const token = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** `private/projects/diary/2026/20260114-141230-a1b2c3d4.jpg` (Asia/Seoul). */
export function diaryPhotoKey(ext: string, now = new Date(), rand = token()): string {
	const k = new Date(now.getTime() + 9 * 3600_000).toISOString();
	return `${PRIVATE_IMAGES}diary/${k.slice(0, 4)}/${k.slice(0, 10).replace(/-/g, "")}-${k.slice(11, 19).replace(/:/g, "")}-${rand}.${EXT.test(ext) ? ext : "png"}`;
}

type Named = Pick<File, "name" | "type">;

function extOf(f: Named): string {
	const byName = /\.([a-z0-9]+)$/i.exec(f.name)?.[1].toLowerCase() ?? "";
	if (EXT.test(byName)) return byName;
	const byType = f.type.replace(/^image\//, "").replace(/\+xml$/, "").replace(/^x-ms-/, "");
	return EXT.test(byType) ? byType : "png";
}

/** Some systems give a HEIC no type. */
export const isPhoto = (f: Named) => f.type.startsWith("image/") || (!f.type && EXT.test(/\.([a-z0-9]+)$/i.exec(f.name)?.[1].toLowerCase() ?? ""));

/** Private pictures an entry shows, in order, each once. */
export const privatePhotosOf = (body: string, bucket: string): string[] => [...new Set(embedsOf(body).map((t) => ownLink(t, bucket)).filter(Boolean))];

/** A JPEG of the same size, when this device can read the picture (iPhone and HEIC); null when it can't. */
export type ToJpeg = (f: Blob) => Promise<ArrayBuffer | null>;

export const canvasJpeg: ToJpeg = async (f) => {
	const url = URL.createObjectURL(f);
	try {
		const img = new Image();
		img.src = url;
		await img.decode();
		const canvas = document.createElement("canvas");
		canvas.width = img.naturalWidth;
		canvas.height = img.naturalHeight;
		canvas.getContext("2d")!.drawImage(img, 0, 0);
		const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
		return blob?.type === "image/jpeg" ? await blob.arrayBuffer() : null;
	} catch {
		return null;
	} finally {
		URL.revokeObjectURL(url);
	}
};

/**
 * Take one picture for an entry. Returns the line for the entry; from then on the picture is safe in
 * this device's box. Throws `PhotoError` (and keeps nothing) when it can't be taken.
 */
export async function takeDiaryPhoto(images: PrivateImages, c: S3Config, f: File, toJpeg: ToJpeg = canvasJpeg): Promise<string> {
	// without a bucket there is no address to write in the entry; a missing key only delays the upload
	if (!c.bucket) throw new PhotoError(`사진을 넣지 않았어요. 설정 › 콘텐츠 스튜디오에 ${missingS3(c).join(", ")} 입력이 필요해요`);
	let ext = extOf(f);
	const jpeg = RARE.test(ext) ? await toJpeg(f) : null;
	if (jpeg) ext = "jpg";
	const bytes = jpeg ?? (await f.arrayBuffer().catch(() => null));
	if (!bytes) throw new PhotoError("사진 파일을 읽지 못했어요");
	if (!bytes.byteLength) throw new PhotoError("빈 파일이에요");
	if (bytes.byteLength > MAX_PHOTO_BYTES) throw new PhotoError("사진 한 장은 16MB까지 넣을 수 있어요");
	const key = diaryPhotoKey(ext);
	const link = s3Link(c.bucket, key);
	await images.add(link, bytes, imageType(key));
	return `![사진](${link})`;
}
