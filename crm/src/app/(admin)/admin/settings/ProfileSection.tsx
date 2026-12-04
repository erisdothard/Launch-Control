"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { NavLayout } from "@/lib/prefs/uiPrefs";
import AvatarUploader from "./AvatarUploader";
import { saveNavLayoutAction } from "./profileActions";

// "You": the settings that belong to one login and nobody else's. Your picture, and which of the
// two menus you use. The Main / Setup menu is here to try; nobody is moved onto it.

const LAYOUTS: { id: NavLayout; name: string; about: string }[] = [
  { id: "classic", name: "Classic menu", about: "One list of every page, in the order you set. This is the menu you have had so far." },
  { id: "setup", name: "Main and Setup", about: "The pages you work in every day under Main. Everything you set up once under Setup, with a checklist that walks you through it." },
];

interface ProfileSectionProps {
  email: string;
  avatar: string | null;
  layout: NavLayout;
  /** Why pictures can't be uploaded here (the client demo), or null. */
  avatarNote: string | null;
}

export default function ProfileSection({ email, avatar, layout, avatarNote }: ProfileSectionProps) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [chosen, setChosen] = useState<NavLayout>(layout);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  function choose(next: NavLayout) {
    if (next === chosen || pending) return;
    const before = chosen;
    setChosen(next);
    setError(null);
    setNote(null);
    start(async () => {
      const result = await saveNavLayoutAction(next);
      if (!result.ok) {
        setChosen(before);
        setError(result.error);
        return;
      }
      setNote(result.where === "account" ? "Saved. Your menu has changed; nobody else's has." : "Changed for this browser. It couldn't be saved to your login, so other devices keep the menu they had.");
      router.refresh();
    });
  }

  function onKey(e: React.KeyboardEvent, index: number) {
    if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(e.key)) return;
    e.preventDefault();
    const forward = e.key === "ArrowDown" || e.key === "ArrowRight";
    const next = LAYOUTS[(index + (forward ? 1 : LAYOUTS.length - 1)) % LAYOUTS.length];
    choose(next.id);
    document.getElementById(`layout-${next.id}`)?.focus();
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 id="profile-heading" className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--color-steel)]">
          You
        </h2>
        <p className="mt-1.5 max-w-2xl text-base text-[var(--color-text-muted)]">
          Settings for your login, <span className="text-[var(--color-text)] [overflow-wrap:anywhere] max-sm:block">{email}</span>. Nothing here changes what anyone else sees.
        </p>
      </div>

      <section aria-labelledby="picture-heading" className="card p-5 sm:p-7">
        <h3 id="picture-heading" className="mb-4 text-[17px] font-semibold text-[var(--color-text)]">
          Profile picture
        </h3>
        <AvatarUploader email={email} saved={avatar} disabledNote={avatarNote} />
      </section>

      <section aria-labelledby="layout-heading" className="card p-5 sm:p-7">
        <h3 id="layout-heading" className="text-[17px] font-semibold text-[var(--color-text)]">
          Menu layout
        </h3>
        <p className="mt-1 max-w-2xl text-[15px] text-[var(--color-text-muted)]">Every page is in both menus. Switch back whenever you like.</p>
        <div role="radiogroup" aria-labelledby="layout-heading" className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {LAYOUTS.map((l, i) => {
            const on = l.id === chosen;
            return (
              <button
                key={l.id}
                id={`layout-${l.id}`}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                onClick={() => choose(l.id)}
                onKeyDown={(e) => onKey(e, i)}
                className={`flex items-start gap-3.5 rounded-[var(--radius-md)] px-4 py-4 text-left duration-[var(--duration-fast)] active:bg-[var(--color-bg-primary)] ${
                  on
                    ? "bg-[var(--color-bg-secondary)] shadow-[inset_0_0_0_1.5px_var(--color-steel)]"
                    : "shadow-[inset_0_0_0_1px_var(--color-border-bright)] hover:bg-[var(--color-bg-hover)] hover:shadow-[inset_0_0_0_1px_var(--color-steel)]"
                }`}
              >
                <span aria-hidden="true" className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${on ? "shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "shadow-[inset_0_0_0_1.5px_var(--color-border-bright)]"}`}>
                  <span className={`h-2.5 w-2.5 rounded-full bg-[var(--color-accent)] transition-transform duration-[var(--duration-fast)] ${on ? "scale-100" : "scale-0"}`} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[16px] font-semibold text-[var(--color-text)]">{l.name}</span>
                  <span className="mt-1 block text-[15px] text-[var(--color-text-muted)]">{l.about}</span>
                </span>
              </button>
            );
          })}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
            {error}
          </p>
        )}
        {note && !error && (
          <p role="status" className="mt-3 text-[15px] text-[var(--color-text-muted)]">
            {note}
          </p>
        )}
      </section>
    </div>
  );
}
