import { initials } from "./url";

// Tinted initials, the mock's .av: a quiet colour per person so a list scans by face, not by text.
const TINTS = [
  ["var(--avatar-1-bg)", "var(--avatar-1-fg)"],
  ["var(--avatar-3-bg)", "var(--avatar-3-fg)"],
  ["var(--avatar-2-bg)", "var(--avatar-2-fg)"],
  ["var(--avatar-6-bg)", "var(--avatar-6-fg)"],
  ["var(--avatar-5-bg)", "var(--avatar-5-fg)"],
  ["var(--avatar-4-bg)", "var(--avatar-4-fg)"],
];

function tint(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
}

interface AvatarProps {
  name: string;
  seed?: string;
  size?: number;
  /** A team member's profile picture (Settings › You); shown instead of the initials when there is one. */
  src?: string | null;
}

export default function Avatar({ name, seed, size = 40, src = null }: AvatarProps) {
  const [bg, fg] = tint((seed ?? name).toLowerCase());
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element -- a 256px picture served by our own route; next/image adds nothing
    return <img src={src} alt="" aria-hidden="true" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size, background: bg }} />;
  }
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full font-semibold"
      style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.36) }}
    >
      {initials(name)}
    </span>
  );
}
