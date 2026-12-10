import type { GroupKey } from "@/lib/nav/groups";

// One line-drawn icon per entry of the Main / Setup menu (lib/nav/groups.ts), shared by the sidebar
// and the phone's More sheet. The Main icons are the classic menu's own drawings, so a page keeps
// its picture when someone switches layouts.

export type NavIconName = GroupKey | "checklist" | "activity" | "ops";

const DRAWINGS: Record<NavIconName, React.ReactNode> = {
  today: <path d="M2 10h4l2.2-5.5 3.6 11 2.2-5.5H18" />,
  inbox: (
    <>
      <path d="M3 5.5h14v9H3z" />
      <path d="M3 6l7 5 7-5" />
    </>
  ),
  pipeline: (
    <>
      <path d="M10 2v16M6 6l4-4 4 4M5 10h10" />
      <rect x="3" y="12" width="14" height="6" rx="1.5" />
    </>
  ),
  leads: (
    <>
      <circle cx="7" cy="6" r="3" />
      <path d="M2 17c0-3 2.5-5 5-5s5 2 5 5" />
      <circle cx="14" cy="7" r="2.5" />
      <path d="M14 11.5c2 0 4 1.5 4 4" />
    </>
  ),
  leadgen: (
    <>
      <circle cx="9" cy="9" r="6" />
      <path d="M13.5 13.5L17.5 17.5" />
    </>
  ),
  campaigns: (
    <>
      <path d="M3 8v4h3l5 4V4L6 8z" />
      <path d="M14 7.5a3.5 3.5 0 0 1 0 5M16 5a7 7 0 0 1 0 10" />
    </>
  ),
  analytics: <path d="M3 17h14M6 14v-4M10 14V5M14 14V8" />,
  sites: (
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
      <path d="M2.5 7.5h15M5 5.8h.01M7.2 5.8h.01" />
    </>
  ),
  customers: (
    <>
      <circle cx="10" cy="6" r="4" />
      <path d="M3 18c0-3.5 3-6 7-6s7 2.5 7 6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4" width="14" height="13" rx="2" />
      <path d="M3 8h14M7 2.5v3M13 2.5v3" />
    </>
  ),
  tasks: (
    <>
      <rect x="3" y="3" width="14" height="14" rx="2.5" />
      <path d="M7 10l2 2 4-4" />
    </>
  ),
  business: (
    <>
      <path d="M4 17V4.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1V17" />
      <path d="M12 8.5h3a1 1 0 0 1 1 1V17M2.5 17h15M7 7h2M7 10h2M7 13h2" />
    </>
  ),
  products: (
    <>
      <path d="M3 6.5L10 3l7 3.5v7L10 17l-7-3.5z" />
      <path d="M3 6.5l7 3.5 7-3.5M10 10v7" />
    </>
  ),
  audiences: (
    <>
      <circle cx="10" cy="10" r="7" />
      <circle cx="10" cy="10" r="3.5" />
      <path d="M10 10h.01" />
    </>
  ),
  training: (
    <>
      <path d="M3 5.5a1.5 1.5 0 0 1 1.5-1.5H9v12H4.5A1.5 1.5 0 0 1 3 14.5z" />
      <path d="M17 5.5A1.5 1.5 0 0 0 15.5 4H11v12h4.5a1.5 1.5 0 0 0 1.5-1.5z" />
      <path d="M5.5 7.5h1.5M5.5 10h1.5M13 7.5h1.5M13 10h1.5" />
    </>
  ),
  accounts: (
    <>
      <circle cx="10" cy="10" r="3" />
      <path d="M13 7v4a2 2 0 0 0 4 0v-1a7 7 0 1 0-2.7 5.5" />
    </>
  ),
  sending: (
    <>
      <path d="M17 3L9 11" />
      <path d="M17 3l-5 14-3-6-6-3z" />
    </>
  ),
  suppression: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M5 5l10 10" />
    </>
  ),
  integrations: (
    <>
      <path d="M8 12l4-4" />
      <path d="M9.5 6.5L11 5a2.8 2.8 0 0 1 4 4l-1.5 1.5M10.5 13.5L9 15a2.8 2.8 0 0 1-4-4l1.5-1.5" />
    </>
  ),
  workspace: (
    <>
      <circle cx="10" cy="10" r="2.5" />
      <path d="M10 2.5v2M10 15.5v2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M2.5 10h2M15.5 10h2M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" />
    </>
  ),
  checklist: <path d="M3.5 5.5l1.5 1.5L7.5 4.5M11 6h6M3.5 11.5l1.5 1.5 2.5-2.5M11 12h6M4 17.5h3M11 17.5h6" />,
  activity: (
    <>
      <path d="M3 3v14h14" />
      <path d="M6 14l3-4 3 2 4-6" />
    </>
  ),
  ops: (
    <>
      <rect x="2.5" y="4" width="15" height="11" rx="1.5" />
      <path d="M8.5 7.5v4l3.5-2z" />
    </>
  ),
};

interface NavIconProps {
  name: NavIconName;
  size?: number;
  className?: string;
}

export default function NavIcon({ name, size = 20, className }: NavIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {DRAWINGS[name]}
    </svg>
  );
}
