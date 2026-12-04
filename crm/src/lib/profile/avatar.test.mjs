// Profile picture rules: what the server accepts, stored paths, and the crop maths (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/profile/avatar.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  AVATAR_MAX_BYTES,
  AVATAR_ACCEPT,
  checkAvatarUpload,
  checkAvatarSource,
  sniffImageType,
  avatarPath,
  isAvatarPath,
  avatarUrl,
  contentTypeOfPath,
  cropRect,
  panCrop,
  clampCrop,
  CENTRED,
} = await import("./avatar.ts");

const bytes = (...b) => Uint8Array.from(b);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const GIF = new TextEncoder().encode("GIF89a......");
const USER = "3f2b8c1e-7a4d-4e9b-9c0a-1d2e3f4a5b6c";

test("the three photo formats are recognised by their bytes", () => {
  assert.equal(sniffImageType(PNG), "image/png");
  assert.equal(sniffImageType(JPEG), "image/jpeg");
  assert.equal(sniffImageType(WEBP), "image/webp");
  assert.equal(sniffImageType(SVG), null);
  assert.equal(sniffImageType(GIF), null);
  assert.equal(sniffImageType(bytes()), null);
  // RIFF that isn't WebP (a .wav) is not an image.
  assert.equal(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45)), null);
});

test("a good upload passes and gets the extension of what it really is", () => {
  assert.deepEqual(checkAvatarUpload({ type: "image/webp", size: 18_000, head: WEBP }), { ok: true, type: "image/webp", extension: "webp" });
  assert.deepEqual(checkAvatarUpload({ type: "image/jpeg", size: 18_000, head: JPEG }), { ok: true, type: "image/jpeg", extension: "jpg" });
  assert.deepEqual(checkAvatarUpload({ type: "image/png", size: AVATAR_MAX_BYTES, head: PNG }), { ok: true, type: "image/png", extension: "png" });
});

test("SVG is refused, by name and when disguised", () => {
  assert.equal(checkAvatarUpload({ type: "image/svg+xml", size: 500, head: SVG }).ok, false);
  const disguised = checkAvatarUpload({ type: "image/png", size: 500, head: SVG });
  assert.equal(disguised.ok, false);
  assert.match(disguised.error, /isn't the kind of image it says/);
  assert.ok(!AVATAR_ACCEPT.includes("svg"));
});

test("wrong types, mismatched types, empty and oversized files are refused", () => {
  assert.equal(checkAvatarUpload({ type: "image/gif", size: 500, head: GIF }).ok, false);
  assert.equal(checkAvatarUpload({ type: "text/html", size: 500, head: SVG }).ok, false);
  assert.equal(checkAvatarUpload({ type: "", size: 500, head: PNG }).ok, false);
  assert.equal(checkAvatarUpload({ type: "image/jpeg", size: 500, head: PNG }).ok, false, "declared JPEG, really PNG");
  assert.equal(checkAvatarUpload({ type: "image/webp", size: 0, head: WEBP }).ok, false);
  assert.equal(checkAvatarUpload({ type: "image/webp", size: Number.NaN, head: WEBP }).ok, false);
  const big = checkAvatarUpload({ type: "image/webp", size: AVATAR_MAX_BYTES + 1, head: WEBP });
  assert.equal(big.ok, false);
  assert.match(big.error, /over 2 MB/);
});

test("the browser's first check allows large originals but not other file kinds", () => {
  assert.equal(checkAvatarSource({ type: "image/jpeg", size: 8 * 1024 * 1024 }).ok, true);
  assert.equal(checkAvatarSource({ type: "image/svg+xml", size: 100 }).ok, false);
  assert.equal(checkAvatarSource({ type: "image/jpeg", size: 21 * 1024 * 1024 }).ok, false);
});

test("stored paths sit in the person's own folder and carry a version", () => {
  const path = avatarPath(USER, 1764800000000, "webp");
  assert.equal(path, `${USER}/avatar-v1764800000000.webp`);
  assert.notEqual(avatarPath(USER, 1764800000001, "webp"), path, "a new upload gets a new name");
  assert.equal(avatarPath(USER.toUpperCase(), 1764800000000, "jpg"), `${USER}/avatar-v1764800000000.jpg`);
  assert.equal(avatarPath("../../etc", 1764800000000, "webp"), null);
  assert.equal(avatarPath(USER, 1764800000000, "svg"), null);
  assert.equal(avatarUrl(path), `/api/avatar/${path}`);
});

test("only well-formed paths are served", () => {
  assert.ok(isAvatarPath(`${USER}/avatar-v1764800000000.png`));
  for (const bad of [null, 7, "", `${USER}/../x.webp`, `${USER}/avatar-v1.webp`, `${USER}/avatar-v1764800000000.svg`, `/${USER}/avatar-v1764800000000.webp`, `x/${USER}/avatar-v1764800000000.webp`, "https://evil.example/a.webp"]) {
    assert.equal(isAvatarPath(bad), false, String(bad));
    assert.equal(avatarUrl(bad), null);
  }
  assert.equal(contentTypeOfPath("a/avatar-v1764800000000.jpg"), "image/jpeg");
  assert.equal(contentTypeOfPath("a/avatar-v1764800000000.png"), "image/png");
  assert.equal(contentTypeOfPath("a/avatar-v1764800000000.webp"), "image/webp");
});

test("the crop is always a square inside the photo", () => {
  assert.deepEqual(cropRect(400, 300, CENTRED), { sx: 50, sy: 0, side: 300 });
  assert.deepEqual(cropRect(300, 600, { zoom: 1, x: 0.5, y: 0 }), { sx: 0, sy: 0, side: 300 });
  assert.deepEqual(cropRect(400, 400, { zoom: 2, x: 1, y: 1 }), { sx: 200, sy: 200, side: 200 });
  for (const crop of [{ zoom: 99, x: 5, y: -3 }, { zoom: Number.NaN, x: Number.NaN, y: 0.2 }, { zoom: 0, x: 0.5, y: 0.5 }]) {
    const { sx, sy, side } = cropRect(640, 480, crop);
    assert.ok(sx >= 0 && sy >= 0 && sx + side <= 640 + 1e-9 && sy + side <= 480 + 1e-9 && side >= 1, JSON.stringify(crop));
  }
  assert.deepEqual(clampCrop({ zoom: 10, x: 2, y: -1 }), { zoom: 3, x: 1, y: 0 });
});

test("dragging moves the photo under the square and stops at its edges", () => {
  // 400x300 at zoom 1: 100px of room across, none down. Preview 150px, so one preview pixel is 2 photo pixels.
  const right = panCrop(400, 300, CENTRED, 10, 10, 150);
  assert.ok(Math.abs(right.x - 0.3) < 1e-9, "dragging right shows more of the left");
  assert.equal(right.y, 0.5, "no room to move down");
  assert.equal(panCrop(400, 300, CENTRED, 9999, 0, 150).x, 0);
  assert.equal(panCrop(400, 300, CENTRED, -9999, 0, 150).x, 1);
  assert.deepEqual(CENTRED, { zoom: 1, x: 0.5, y: 0.5 });
});
