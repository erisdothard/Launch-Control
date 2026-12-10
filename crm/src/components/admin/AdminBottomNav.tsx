"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Role } from "@/lib/auth/roles";
import { isOwner } from "@/lib/auth/owner";
import { NAV_HREF, NAV_KEYS, type NavKey } from "@/lib/nav/order";
import { MAIN_ENTRIES, MAIN_KEYS, SETUP_CHECKLIST_HREF, SETUP_LIST, isMainKey, mainOrder, reorderableMain, withMainOrder, type NavEntry } from "@/lib/nav/groups";
import type { NavLayout } from "@/lib/prefs/uiPrefs";
import { useNavOrder } from "./useNavOrder";
import NavReorder from "./NavReorder";
import NavIcon from "./NavIcon";
import type { SetupProgress } from "./SidebarGroups";

const mainTabs = [
  {
    label: "Today",
    href: "/admin/dashboard",
    icon: (
      <svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="2" width="7" height="7" rx="1" />
        <rect x="11" y="2" width="7" height="7" rx="1" />
        <rect x="2" y="11" width="7" height="7" rx="1" />
        <rect x="11" y="11" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    label: "Inbox",
    href: "/admin/inbox",
    icon: (
      <svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5.5h14v9H3z" />
        <path d="M3 6l7 5 7-5" />
      </svg>
    ),
  },
  {
    label: "Leads",
    href: "/admin/leads",
    icon: (
      <svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="7" cy="6" r="3" />
        <path d="M2 17c0-3 2.5-5 5-5s5 2 5 5" />
        <circle cx="14" cy="7" r="2.5" />
        <path d="M14 11.5c2 0 4 1.5 4 4" />
      </svg>
    ),
  },
  {
    label: "Pipeline",
    href: "/admin/deals",
    icon: (
      <svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 2v16M6 6l4-4 4 4M5 10h10" />
        <rect x="3" y="12" width="14" height="6" rx="1" />
      </svg>
    ),
  },
];

// Owner-only: the agent ops page. Never rendered for Max or the demo.
const opsLink = {
  label: "Agent Ops",
  href: "/admin/ops",
  icon: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="4" width="15" height="11" rx="1.5" />
      <path d="M8.5 7.5v4l3.5-2z" />
    </svg>
  ),
};

// The real CRM links to the client demo so Max can open it in front of a client; same rule as the
// sidebar. The demo deployment itself has no such link.
const demoUrl = process.env.NEXT_PUBLIC_DEMO_MODE === "1" ? null : (process.env.NEXT_PUBLIC_DEMO_URL ?? null);

const baseMoreLinks = [
  {
    label: "Customers",
    href: "/admin/customers",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="6" r="4" />
        <path d="M3 18c0-3.5 3-6 7-6s7 2.5 7 6" />
      </svg>
    ),
  },
  {
    label: "Campaigns",
    href: "/admin/campaigns",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 8v4h3l5 4V4L6 8z" />
        <path d="M14 7.5a3.5 3.5 0 0 1 0 5M16 5a7 7 0 0 1 0 10" />
      </svg>
    ),
  },
  {
    label: "Lead Gen",
    href: "/admin/lead-gen",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="9" r="6" />
        <path d="M13.5 13.5L17.5 17.5" />
      </svg>
    ),
  },
  {
    label: "Sites",
    href: "/admin/sites",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
        <path d="M2.5 7.5h15M5 5.8h.01M7.2 5.8h.01" />
      </svg>
    ),
  },
  {
    label: "Analytics",
    href: "/admin/analytics",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 16V10M10 16V4M16 16V7" />
      </svg>
    ),
  },
  {
    label: "Do not contact",
    href: "/admin/suppression",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="7" />
        <path d="M5 5l10 10" />
      </svg>
    ),
  },
  {
    label: "Training",
    href: "/admin/training",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5.5a1.5 1.5 0 0 1 1.5-1.5H9v12H4.5A1.5 1.5 0 0 1 3 14.5z" />
        <path d="M17 5.5A1.5 1.5 0 0 0 15.5 4H11v12h4.5a1.5 1.5 0 0 0 1.5-1.5z" />
        <path d="M5.5 7.5h1.5M5.5 10h1.5M13 7.5h1.5M13 10h1.5" />
      </svg>
    ),
  },
  {
    label: "Calendar",
    href: "/admin/calendar",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="14" height="13" rx="2" />
        <path d="M3 8h14M7 2.5v3M13 2.5v3" />
      </svg>
    ),
  },
  {
    label: "Tasks",
    href: "/admin/tasks",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="14" height="14" rx="2" />
        <path d="M7 10l2 2 4-4" />
      </svg>
    ),
  },
  {
    label: "Activity Log",
    href: "/admin/activity",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3v14h14" />
        <path d="M6 14l3-4 3 2 4-6" />
      </svg>
    ),
  },
  {
    label: "Settings",
    href: "/admin/settings",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="2.5" />
        <path d="M10 2.5v2M10 15.5v2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M2.5 10h2M15.5 10h2M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" />
      </svg>
    ),
  },
];

const KEY_BY_HREF = new Map(NAV_KEYS.map((k) => [NAV_HREF[k], k]));
const NAV_TABS = new Map([...mainTabs, ...baseMoreLinks].flatMap((t) => (KEY_BY_HREF.has(t.href) ? [[KEY_BY_HREF.get(t.href)!, t] as const] : [])));
const EXTRA_LINKS = baseMoreLinks.filter((l) => !KEY_BY_HREF.has(l.href));

interface AdminBottomNavProps {
  role: Role;
  userEmail: string;
  userId: string;
  navOrder: NavKey[] | null;
  /** "setup" is the Main / Setup menu, for people who turned it on; everyone else keeps the classic one. */
  layout?: NavLayout;
  /** Where the setup checklist stands (Main / Setup menu only). */
  setup?: SetupProgress | null;
}

interface BarLink {
  label: string;
  href: string;
  icon: React.ReactNode;
  active: boolean;
}

// Phones: the user's first four nav items are the tab bar; the rest sit under More, in their order.
// In the Main / Setup menu the bar and the top of More are Main, and Setup has its own part of More.
export default function AdminBottomNav({ userEmail, userId, navOrder, layout = "classic", setup = null }: AdminBottomNavProps) {
  const pathname = usePathname();
  const search = useSearchParams();
  const param = (name: string) => search.get(name);
  const grouped = layout === "setup";
  const { order, save } = useNavOrder(userId, navOrder);
  const [draft, setDraft] = useState<NavKey[] | null>(null);
  const ordered = order.map((k) => NAV_TABS.get(k)!);
  // The panel is open only for the path it was opened on, so navigating closes it.
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const moreOpen = openedAt === pathname;
  const panelRef = useRef<HTMLDivElement>(null);

  function isActive(href: string) {
    if (href === "/admin/dashboard") return pathname === "/admin/dashboard" || pathname === "/admin";
    return pathname.startsWith(href);
  }

  const classic = (t: { label: string; href: string; icon: React.ReactNode }): BarLink => ({ ...t, active: isActive(t.href) });
  const entryLink = (e: NavEntry, size: number, short = false): BarLink => ({
    label: short ? (e.shortLabel ?? e.label) : e.label,
    href: e.href,
    icon: <NavIcon name={e.key} size={size} />,
    active: e.isCurrent(pathname, param),
  });
  const main = mainOrder(order);
  const extras = [...EXTRA_LINKS.filter((l) => !grouped || l.href !== "/admin/settings"), ...(isOwner(userEmail) ? [opsLink] : [])].map(classic);
  const barTabs: BarLink[] = grouped ? main.slice(0, 4).map((k) => entryLink(MAIN_ENTRIES[k], 24, true)) : ordered.slice(0, 4).map(classic);
  const moreLinks: BarLink[] = grouped ? [...main.slice(4).map((k) => entryLink(MAIN_ENTRIES[k], 20)), ...extras] : [...ordered.slice(4).map(classic), ...extras];
  const setupLinks: BarLink[] = grouped ? SETUP_LIST.map((e) => entryLink(e, 20)) : [];
  const unfinished = grouped && setup && !setup.complete ? setup : null;
  const isMoreActive = [...moreLinks, ...setupLinks].some((link) => link.active) || (grouped && pathname === SETUP_CHECKLIST_HREF);
  const sheetLink = (active: boolean) =>
    `flex items-center gap-3.5 rounded-[var(--radius-sm)] px-4 py-3.5 text-base font-medium ${
      active ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]" : "text-[var(--color-text-muted)] active:bg-[var(--color-bg-hover)] active:text-[var(--color-text)]"
    }`;

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpenedAt(null);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  return (
    <div className="fixed right-0 bottom-0 left-0 z-50 shell:hidden" ref={panelRef}>
      {/* Slide-up panel */}
      <div
        className={`border-t border-[var(--color-border)] bg-[var(--color-bg-card)] duration-300 ease-out ${
          moreOpen ? "max-h-[32rem] overflow-y-auto" : "max-h-0 overflow-hidden border-t-0"
        }`}
      >
        <div className="px-4 py-3">
          <div className="mb-2 border-b border-[var(--color-border)] pb-2">
            <Link
              href="/admin/update-password"
              className="flex w-full items-center gap-3.5 rounded-[var(--radius-sm)] px-4 py-3.5 text-base font-medium text-[var(--color-text-muted)] active:bg-[var(--color-bg-hover)] active:text-[var(--color-text)]"
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="9" width="12" height="8" rx="1" />
                <path d="M6 9V6a4 4 0 0 1 8 0v3" />
              </svg>
              Change Password
            </Link>
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="flex w-full items-center gap-3.5 rounded-[var(--radius-sm)] px-4 py-3.5 text-base font-medium text-[var(--color-accent)] active:bg-[var(--color-bg-hover)]"
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 17H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4M13 13l4-4-4-4M17 9H7" />
                </svg>
                Sign Out
              </button>
            </form>
          </div>

          <ul className="space-y-1">
            {moreLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={link.active ? "page" : undefined}
                  className={
                    grouped
                      ? sheetLink(link.active)
                      : `flex items-center gap-3.5 rounded-[var(--radius-sm)] px-4 py-3.5 text-base font-medium ${
                          link.active
                            ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                            : "text-[var(--color-text-muted)] active:bg-[var(--color-bg-hover)] active:text-[var(--color-text)]"
                        }`
                  }
                >
                  {link.icon}
                  {link.label}
                </Link>
              </li>
            ))}
            {grouped && (
              <li className="mt-2 border-t border-[var(--color-border)] pt-3">
                <h2 className="px-4 pb-1 text-[14px] font-semibold text-[var(--color-text-dim)]">Setup</h2>
                <ul className="space-y-1" aria-label="Setup">
                  {unfinished && (
                    <li>
                      <Link href={SETUP_CHECKLIST_HREF} aria-current={pathname === SETUP_CHECKLIST_HREF ? "page" : undefined} className={sheetLink(pathname === SETUP_CHECKLIST_HREF)}>
                        <NavIcon name="checklist" />
                        Setup checklist
                        <span className="ml-auto text-[15px] font-normal text-[var(--color-text-dim)] tabular">
                          {unfinished.settled} of {unfinished.total}
                        </span>
                      </Link>
                    </li>
                  )}
                  {setupLinks.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href} aria-current={link.active ? "page" : undefined} className={sheetLink(link.active)}>
                        {link.icon}
                        {link.label}
                      </Link>
                    </li>
                  ))}
                  <li>
                    <Link href="/admin/settings?tab=profile" className={sheetLink(pathname === "/admin/settings" && param("tab") === "profile")}>
                      <NavIcon name="customers" />
                      Your profile
                    </Link>
                  </li>
                </ul>
              </li>
            )}
            <li>
              <button
                type="button"
                onClick={() => {
                  setDraft(grouped ? reorderableMain(main) : order);
                  setOpenedAt(null);
                }}
                className="flex w-full items-center gap-3.5 rounded-[var(--radius-sm)] px-4 py-3.5 text-base font-medium text-[var(--color-text-muted)] active:bg-[var(--color-bg-hover)] active:text-[var(--color-text)]"
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7 4v12M7 4L4 7M7 4l3 3M13 16V4M13 16l-3-3M13 16l3-3" />
                </svg>
                {grouped ? "Reorder Main" : "Customize menu"}
              </button>
            </li>
            {demoUrl && (
              <li>
                <a
                  href={demoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3.5 rounded-[var(--radius-sm)] px-4 py-3.5 text-base font-medium text-[var(--color-text-muted)] active:bg-[var(--color-bg-hover)] active:text-[var(--color-text)]"
                >
                  <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center">
                    <span className="h-2 w-2 rounded-full bg-[var(--color-accent)]" />
                  </span>
                  Open the client demo
                </a>
              </li>
            )}
          </ul>
        </div>
      </div>

      {draft && (
        <div role="dialog" aria-modal="true" aria-label={grouped ? "Reorder Main" : "Customize menu"} onKeyDown={(e) => e.key === "Escape" && setDraft(null)} className="fixed inset-0 z-[5] overflow-y-auto bg-[var(--color-bg-primary)] px-4 pt-5 pb-[calc(24px+env(safe-area-inset-bottom))]">
          <h2 className="mb-1 text-[19px] font-semibold text-[var(--color-text)]">{grouped ? "Reorder Main" : "Customize menu"}</h2>
          <p className="mb-4 text-[15px] text-[var(--color-text-muted)]">The first four show in the bar at the bottom; the rest are under More.</p>
          <NavReorder
            large
            items={draft.map((k) => ({
              key: k,
              label: grouped && isMainKey(k) ? MAIN_ENTRIES[k].label : NAV_TABS.get(k)!.label,
              icon: NAV_TABS.get(k)!.icon,
              note: !grouped && k === "inbox" ? "Drafts moves with it" : undefined,
            }))}
            onChange={setDraft}
            onDone={() => {
              save(grouped ? withMainOrder(order, draft) : draft);
              setDraft(null);
            }}
            onReset={() => setDraft(grouped ? reorderableMain(MAIN_KEYS) : [...NAV_KEYS])}
          />
        </div>
      )}

      {/* Bottom tab bar */}
      <nav className="flex items-center justify-around border-t border-[var(--color-border)] bg-[var(--color-bg-card)] px-2 pb-[env(safe-area-inset-bottom)]">
        {barTabs.map((tab) => {
          const active = tab.active;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`relative flex min-h-[64px] min-w-[52px] flex-col items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-medium ${
                active ? "text-[var(--color-accent)]" : "text-[var(--color-text-muted)] active:text-[var(--color-text)]"
              }`}
            >
              {tab.icon}
              {tab.label}
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setOpenedAt(moreOpen ? null : pathname)}
          className={`relative flex min-h-[64px] min-w-[52px] flex-col items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-medium ${
            moreOpen || isMoreActive ? "text-[var(--color-accent)]" : "text-[var(--color-text-muted)] active:text-[var(--color-text)]"
          }`}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
            <circle cx="4" cy="10" r="2" />
            <circle cx="10" cy="10" r="2" />
            <circle cx="16" cy="10" r="2" />
          </svg>
          More
        </button>
      </nav>
    </div>
  );
}
