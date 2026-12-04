"use client";

import { createContext, useContext } from "react";

// A team member's face: their uploaded picture when there is one, their initial when there isn't
// (Settings › You). The layout hands every member's picture to TeamAvatarsProvider once, so any
// screen can show who on the team did something without asking the database again.

/** Picture URL by lower-case email. People with no picture are simply absent. */
export type TeamAvatars = Readonly<Record<string, string>>;

const NO_AVATARS: TeamAvatars = {};
const TeamAvatarsContext = createContext<TeamAvatars>(NO_AVATARS);

export function TeamAvatarsProvider({ avatars, children }: { avatars: TeamAvatars; children: React.ReactNode }) {
  return <TeamAvatarsContext.Provider value={avatars}>{children}</TeamAvatarsContext.Provider>;
}

/** The picture for this team member's email, or null (not on the team, or no picture). */
export function useTeamAvatar(email: string | null | undefined): string | null {
  const avatars = useContext(TeamAvatarsContext);
  return (email && avatars[email.trim().toLowerCase()]) || null;
}

interface UserAvatarProps {
  email: string;
  /** Overrides the saved picture (the Profile page's preview of a new one). */
  src?: string | null;
  size?: number;
  className?: string;
}

export default function UserAvatar({ email, src, size = 32, className = "" }: UserAvatarProps) {
  const saved = useTeamAvatar(email);
  const picture = src === undefined ? saved : src;
  const frame = `shrink-0 rounded-full bg-[var(--color-bg-secondary)] ${className}`;
  if (picture) {
    // eslint-disable-next-line @next/next/no-img-element -- a 256px picture served by our own route; next/image adds nothing
    return <img src={picture} alt="" width={size} height={size} className={`${frame} object-cover`} style={{ width: size, height: size }} />;
  }
  return (
    <span
      aria-hidden="true"
      className={`${frame} grid place-items-center font-semibold text-[var(--color-steel)] uppercase`}
      style={{ width: size, height: size, fontSize: Math.max(13, Math.round(size * 0.4)) }}
    >
      {email ? email[0] : "?"}
    </span>
  );
}
