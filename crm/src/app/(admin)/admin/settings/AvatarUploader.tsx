"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import UserAvatar from "@/components/admin/UserAvatar";
import { AVATAR_ACCEPT, AVATAR_SIZE, CENTRED, CROP_ZOOM_MAX, CROP_ZOOM_MIN, checkAvatarSource, clampCrop, cropRect, panCrop, type Crop } from "@/lib/profile/avatar";
import { removeAvatarAction, uploadAvatarAction } from "./profileActions";

// Your profile picture. Pick a photo, slide it under the circle and zoom until it sits right, then
// save. The browser cuts out the square and shrinks it to 256 pixels before anything is uploaded,
// so a large phone photo is fine; the server checks the result again.

const PREVIEW = 176; // --avatar-xl in tokens.css, as a number: the crop maths and the canvas need pixels
/** How far one arrow-key press moves the photo, in preview pixels. */
const NUDGE = 8;
const WEBP_QUALITY = 0.9;

function draw(canvas: HTMLCanvasElement | null, photo: ImageBitmap, crop: Crop, size: number) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  canvas.width = size;
  canvas.height = size;
  const { sx, sy, side } = cropRect(photo.width, photo.height, crop);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo, sx, sy, side, side, 0, 0, size, size);
}

/** The cropped square as a file: WebP where the browser can make one, JPEG otherwise. */
async function render(photo: ImageBitmap, crop: Crop): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  draw(canvas, photo, crop, AVATAR_SIZE);
  const as = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, WEBP_QUALITY));
  const webp = await as("image/webp");
  // A browser that can't write WebP quietly hands back a PNG; ask for JPEG instead.
  return webp?.type === "image/webp" ? webp : as("image/jpeg");
}

interface AvatarUploaderProps {
  email: string;
  /** The saved picture's URL, or null. */
  saved: string | null;
  /** Uploads are off (the client demo): say why instead of offering it. */
  disabledNote?: string | null;
}

export default function AvatarUploader({ email, saved, disabledNote = null }: AvatarUploaderProps) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [crop, setCrop] = useState<Crop>(CENTRED);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (photo) draw(canvas.current, photo, crop, PREVIEW * 2);
  }, [photo, crop]);
  // Free the decoded photo when it's replaced or the page is left.
  useEffect(() => () => photo?.close(), [photo]);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setDone(null);
    const check = checkAvatarSource(file);
    if (!check.ok) return setError(check.error);
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      setError(null);
      setCrop(CENTRED);
      setPhoto(bitmap);
    } catch {
      setError("That photo couldn't be opened. Try a different one.");
    }
  }

  function pan(dx: number, dy: number) {
    if (photo) setCrop((c) => panCrop(photo.width, photo.height, c, dx, dy, PREVIEW));
  }

  function onKey(e: React.KeyboardEvent) {
    const step: Record<string, [number, number]> = { ArrowLeft: [-NUDGE, 0], ArrowRight: [NUDGE, 0], ArrowUp: [0, -NUDGE], ArrowDown: [0, NUDGE] };
    const move = step[e.key];
    if (!move) return;
    e.preventDefault();
    pan(move[0], move[1]);
  }

  function save() {
    if (!photo) return;
    setError(null);
    start(async () => {
      const blob = await render(photo, crop);
      if (!blob) return setError("Your browser couldn't prepare that photo. Try a different one.");
      const body = new FormData();
      body.set("avatar", new File([blob], "avatar", { type: blob.type }));
      const result = await uploadAvatarAction(body);
      if (!result.ok) return setError(result.error);
      setPhoto(null);
      setDone("Saved. Your picture shows in the menu now.");
      router.refresh();
    });
  }

  function remove() {
    setError(null);
    setDone(null);
    start(async () => {
      const result = await removeAvatarAction();
      if (!result.ok) return setError(result.error);
      setDone("Removed. Your initial shows again.");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-7">
      <div className="shrink-0">
        {photo ? (
          <div
            tabIndex={0}
            role="group"
            aria-label="Position your photo. Drag it, or use the arrow keys."
            onKeyDown={onKey}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={(e) => {
              if (!drag.current) return;
              pan(e.clientX - drag.current.x, e.clientY - drag.current.y);
              drag.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            className="cursor-grab touch-none overflow-hidden rounded-full bg-[var(--color-bg-secondary)] shadow-[inset_0_0_0_1px_var(--color-border-bright)] active:cursor-grabbing"
            style={{ width: PREVIEW, height: PREVIEW }}
          >
            <canvas ref={canvas} aria-hidden="true" className="pointer-events-none h-full w-full" />
          </div>
        ) : (
          <UserAvatar email={email} src={saved} size="xl" className="text-[var(--color-steel)]" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <input ref={input} type="file" accept={AVATAR_ACCEPT} onChange={pick} className="sr-only" tabIndex={-1} aria-hidden="true" />
        {photo ? (
          <>
            <label htmlFor="avatar-zoom" className="block text-[15px] font-medium text-[var(--color-text)]">
              Zoom
            </label>
            <input
              id="avatar-zoom"
              type="range"
              min={CROP_ZOOM_MIN}
              max={CROP_ZOOM_MAX}
              step={0.05}
              value={crop.zoom}
              onChange={(e) => setCrop((c) => clampCrop({ ...c, zoom: Number(e.target.value) }))}
              className="mt-2 block h-11 w-full max-w-xs cursor-pointer accent-[var(--color-accent)]"
            />
            <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">Drag the photo to move it under the circle.</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={pending}>
                {pending ? "Saving..." : "Save picture"}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => input.current?.click()} disabled={pending}>
                Choose another
              </button>
              <button type="button" className="btn-quiet text-[14px]" onClick={() => setPhoto(null)} disabled={pending}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="max-w-md text-[15px] text-[var(--color-text-muted)]">Shown next to your name in the menu and beside the emails you send in the Inbox, so the team can see who did what. People you email never see it.</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => input.current?.click()} disabled={pending || Boolean(disabledNote)}>
                {saved ? "Change picture" : "Upload a picture"}
              </button>
              {saved && (
                <button type="button" className="btn-quiet text-[14px]" onClick={remove} disabled={pending || Boolean(disabledNote)}>
                  {pending ? "Removing..." : "Remove"}
                </button>
              )}
            </div>
            <p className="mt-3 text-[14px] text-[var(--color-text-dim)]">{disabledNote ?? "A JPEG, PNG or WebP photo. You can position it before saving."}</p>
          </>
        )}
        {error && (
          <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
            {error}
          </p>
        )}
        {done && !error && (
          <p role="status" className="mt-3 text-[15px] text-[var(--color-success)]">
            {done}
          </p>
        )}
      </div>
    </div>
  );
}
