// Small presentational pieces the leads list, composer and campaign pages share. No hooks.
import { initials } from "./audience";

const AVATAR_TINTS: [string, string][] = [
  ["var(--avatar-1-bg)", "var(--avatar-1-fg)"],
  ["var(--avatar-2-bg)", "var(--avatar-2-fg)"],
  ["var(--avatar-3-bg)", "var(--avatar-3-fg)"],
  ["var(--avatar-4-bg)", "var(--avatar-4-fg)"],
  ["var(--avatar-5-bg)", "var(--avatar-5-fg)"],
];

function tintFor(seed: string): [string, string] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[h % AVATAR_TINTS.length];
}

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const [bg, fg] = tintFor(name);
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full font-semibold"
      style={{ width: size, height: size, background: bg, color: fg, fontSize: size >= 48 ? 16 : 13 }}
    >
      {initials(name)}
    </span>
  );
}

/** A 22px checkbox that reads at arm's length. */
export function Check({
  checked,
  onChange,
  label,
  indeterminate = false,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  indeterminate?: boolean;
  disabled?: boolean;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      ref={(el) => {
        if (el) el.indeterminate = indeterminate && !checked;
      }}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className="h-[22px] w-[22px] shrink-0 cursor-pointer rounded-[var(--radius-sm)] accent-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40"
    />
  );
}

/** Pill for a campaign or recipient status. Colour only where it means something. */
export function StatusPill({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "live" | "good" | "bad" | "warn" | "dim" }) {
  const tones = {
    neutral: "bg-[var(--color-bg-hover-strong)] text-[var(--color-text-muted)]",
    live: "bg-[var(--color-accent)]/[0.14] text-[var(--color-accent)]",
    good: "bg-[var(--color-success)]/[0.12] text-[var(--color-success)]",
    bad: "bg-[var(--color-hot)]/[0.12] text-[var(--color-hot)]",
    warn: "bg-[var(--color-warm)]/[0.12] text-[var(--color-warm)]",
    dim: "bg-[var(--color-bg-hover)] text-[var(--color-text-dim)]",
  } as const;
  const dots = {
    neutral: "bg-[var(--color-text-dim)]",
    live: "bg-[var(--color-accent)]",
    good: "bg-[var(--color-success)]",
    bad: "bg-[var(--color-hot)]",
    warn: "bg-[var(--color-warm)]",
    dim: "bg-[var(--color-text-dim)]",
  } as const;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[13.5px] font-medium whitespace-nowrap ${tones[tone]}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dots[tone]}`} />
      {label}
    </span>
  );
}

export function campaignTone(status: string): "neutral" | "live" | "good" | "bad" | "warn" | "dim" {
  if (status === "sending") return "live";
  if (status === "scheduled") return "neutral";
  if (status === "sent") return "good";
  if (status === "paused") return "warn";
  return "dim";
}
