// Profile pictures (Max's Nov 25 list, section 11). Pure rules shared by the browser, the server
// action and the tests: what a picture may be, how it is cropped, and what its stored path looks like.
// The browser crops to a square and shrinks it before upload; the server checks the result again
// and never trusts the browser's word for the file type.

export const AVATAR_BUCKET = "avatars";
/** The stored picture: a square this many pixels across. */
export const AVATAR_SIZE = 256;
/** The largest upload the server accepts. The bucket enforces the same number. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
/** The largest original the browser will open to crop; the upload itself is the small square. */
export const AVATAR_MAX_SOURCE_BYTES = 20 * 1024 * 1024;

/** Photo formats only. SVG is left out on purpose: it is a document that can carry scripts. */
export const AVATAR_TYPES = ["image/webp", "image/jpeg", "image/png"] as const;
export type AvatarType = (typeof AVATAR_TYPES)[number];
export const AVATAR_ACCEPT = AVATAR_TYPES.join(",");

const EXTENSION: Record<AvatarType, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };

export function isAvatarType(type: unknown): type is AvatarType {
  return typeof type === "string" && (AVATAR_TYPES as readonly string[]).includes(type);
}

const startsWith = (bytes: Uint8Array, sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);

/** The image format the first bytes of a file actually are, whatever its name or declared type says. */
export function sniffImageType(head: Uint8Array): AvatarType | null {
  if (head.length >= 8 && startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (head.length >= 3 && startsWith(head, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // RIFF....WEBP
  if (head.length >= 12 && startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

export type AvatarCheck = { ok: true; type: AvatarType; extension: string } | { ok: false; error: string };

/**
 * The server-side check on an upload. `head` is the file's first bytes (twelve are enough).
 * Size first, then the declared type, then the bytes themselves must be that type.
 */
export function checkAvatarUpload(file: { type: string; size: number; head: Uint8Array }): AvatarCheck {
  if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, error: "That file is empty. Choose a photo." };
  if (file.size > AVATAR_MAX_BYTES) return { ok: false, error: "That picture is over 2 MB. Choose a smaller one." };
  if (!isAvatarType(file.type)) return { ok: false, error: "Use a JPEG, PNG or WebP photo." };
  const actual = sniffImageType(file.head);
  if (actual !== file.type) return { ok: false, error: "That file isn't the kind of image it says it is. Use a JPEG, PNG or WebP photo." };
  return { ok: true, type: actual, extension: EXTENSION[actual] };
}

/** The check the browser runs on the file a person picks, before opening it to crop. */
export function checkAvatarSource(file: { type: string; size: number }): { ok: true } | { ok: false; error: string } {
  if (!isAvatarType(file.type)) return { ok: false, error: "Use a JPEG, PNG or WebP photo." };
  if (file.size > AVATAR_MAX_SOURCE_BYTES) return { ok: false, error: "That photo is over 20 MB. Choose a smaller one." };
  return { ok: true };
}

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AVATAR_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/avatar-v\d{10,16}\.(webp|jpg|png)$/;

/**
 * Where a picture is stored: the person's own folder, with a new name for every upload so a
 * browser never shows an old picture from its cache. Null when the user id isn't one.
 */
export function avatarPath(userId: string, version: number, extension: string): string | null {
  const id = userId.toLowerCase();
  const path = `${id}/avatar-v${Math.trunc(version)}.${extension}`;
  return USER_ID.test(id) && AVATAR_PATH.test(path) ? path : null;
}

export function isAvatarPath(path: unknown): path is string {
  return typeof path === "string" && AVATAR_PATH.test(path);
}

/** The URL the CRM serves a stored picture from (signed-in team members only), or null. */
export function avatarUrl(path: string | null | undefined): string | null {
  return isAvatarPath(path) ? `/api/avatar/${path}` : null;
}

export function contentTypeOfPath(path: string): AvatarType {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg")) return "image/jpeg";
  return "image/webp";
}

// --- cropping ---------------------------------------------------------------------------------

export const CROP_ZOOM_MIN = 1;
export const CROP_ZOOM_MAX = 3;

export interface Crop {
  /** 1 fits the photo's shorter side to the square; up to 3 closes in. */
  zoom: number;
  /** Where the square sits along each axis of the room left over: 0 one edge, 0.5 centred, 1 the other. */
  x: number;
  y: number;
}

export const CENTRED: Crop = { zoom: 1, x: 0.5, y: 0.5 };

const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);

export function clampCrop(crop: Crop): Crop {
  return { zoom: clamp(crop.zoom, CROP_ZOOM_MIN, CROP_ZOOM_MAX), x: clamp(crop.x, 0, 1), y: clamp(crop.y, 0, 1) };
}

/** The square region of the photo (in its own pixels) that the crop keeps. */
export function cropRect(width: number, height: number, crop: Crop): { sx: number; sy: number; side: number } {
  const c = clampCrop(crop);
  const side = Math.max(1, Math.min(width, height) / c.zoom);
  return { sx: (width - side) * c.x, sy: (height - side) * c.y, side };
}

/** The crop after dragging the photo by (dx, dy) pixels inside a preview `previewSize` pixels across. */
export function panCrop(width: number, height: number, crop: Crop, dx: number, dy: number, previewSize: number): Crop {
  const c = clampCrop(crop);
  const { side } = cropRect(width, height, c);
  const perPixel = side / previewSize;
  const roomX = width - side;
  const roomY = height - side;
  return clampCrop({
    zoom: c.zoom,
    // Dragging the photo right shows more of its left: the kept square moves left.
    x: roomX > 0 ? c.x - (dx * perPixel) / roomX : 0.5,
    y: roomY > 0 ? c.y - (dy * perPixel) / roomY : 0.5,
  });
}
