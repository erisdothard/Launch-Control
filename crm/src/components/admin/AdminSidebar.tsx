"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Role } from "@/lib/auth/roles";
import { BrandMark } from "@/components/brand/BrandMark";
import { isOwner } from "@/lib/auth/owner";
import { useState } from "react";
import { NAV_KEYS, type NavKey } from "@/lib/nav/order";
import { useNavOrder } from "./useNavOrder";
import NavReorder from "./NavReorder";
import SidebarGroups, { type SetupProgress } from "./SidebarGroups";
import UserAvatar from "./UserAvatar";
import { MAIN_ENTRIES, MAIN_KEYS, isMainKey, mainOrder, reorderableMain, withMainOrder } from "@/lib/nav/groups";
import type { NavLayout } from "@/lib/prefs/uiPrefs";

const crmItems = [
  {
    label: "Today",
    key: "today" as NavKey,
    href: "/admin/dashboard",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 10h4l2.2-5.5 3.6 11 2.2-5.5H18" />
      </svg>
    ),
  },
  {
    label: "Inbox",
    key: "inbox" as NavKey,
    href: "/admin/inbox",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5.5h14v9H3z" />
        <path d="M3 6l7 5 7-5" />
      </svg>
    ),
  },
  {
    label: "Leads",
    key: "leads" as NavKey,
    href: "/admin/leads",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="7" cy="6" r="3" />
        <path d="M2 17c0-3 2.5-5 5-5s5 2 5 5" />
        <circle cx="14" cy="7" r="2.5" />
        <path d="M14 11.5c2 0 4 1.5 4 4" />
      </svg>
    ),
  },
  {
    label: "Pipeline",
    key: "pipeline" as NavKey,
    href: "/admin/deals",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10 2v16M6 6l4-4 4 4M5 10h10" />
        <rect x="3" y="12" width="14" height="6" rx="1.5" />
      </svg>
    ),
  },
  {
    label: "Customers",
    key: "customers" as NavKey,
    href: "/admin/customers",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="6" r="4" />
        <path d="M3 18c0-3.5 3-6 7-6s7 2.5 7 6" />
      </svg>
    ),
  },
  {
    label: "Calendar",
    key: "calendar" as NavKey,
    href: "/admin/calendar",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="14" height="13" rx="2" />
        <path d="M3 8h14M7 2.5v3M13 2.5v3" />
      </svg>
    ),
  },
  {
    label: "Tasks",
    key: "tasks" as NavKey,
    href: "/admin/tasks",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="14" height="14" rx="2.5" />
        <path d="M7 10l2 2 4-4" />
      </svg>
    ),
  },
  {
    label: "Campaigns",
    key: "campaigns" as NavKey,
    href: "/admin/campaigns",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 8v4h3l5 4V4L6 8z" />
        <path d="M14 7.5a3.5 3.5 0 0 1 0 5M16 5a7 7 0 0 1 0 10" />
      </svg>
    ),
  },
  {
    label: "Lead Gen",
    key: "leadgen" as NavKey,
    href: "/admin/lead-gen",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="9" r="6" />
        <path d="M13.5 13.5L17.5 17.5" />
      </svg>
    ),
  },
  {
    label: "Sites",
    key: "sites" as NavKey,
    href: "/admin/sites",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
        <path d="M2.5 7.5h15M5 5.8h.01M7.2 5.8h.01" />
      </svg>
    ),
  },
  {
    label: "Analytics",
    key: "analytics" as NavKey,
    href: "/admin/analytics",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 16V10M10 16V4M16 16V7" />
      </svg>
    ),
  },
  {
    label: "Do not contact",
    key: "suppression" as NavKey,
    href: "/admin/suppression",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="7" />
        <path d="M5 5l10 10" />
      </svg>
    ),
  },  {
    label: "Training",
    key: "training" as NavKey,
    href: "/admin/training",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5.5a1.5 1.5 0 0 1 1.5-1.5H9v12H4.5A1.5 1.5 0 0 1 3 14.5z" />
        <path d="M17 5.5A1.5 1.5 0 0 0 15.5 4H11v12h4.5a1.5 1.5 0 0 0 1.5-1.5z" />
        <path d="M5.5 7.5h1.5M5.5 10h1.5M13 7.5h1.5M13 10h1.5" />
      </svg>
    ),
  },
];

const footItems = [
  {
    label: "Activity Log",
    href: "/admin/activity",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3v14h14" />
        <path d="M6 14l3-4 3 2 4-6" />
      </svg>
    ),
  },
  {
    label: "Settings",
    href: "/admin/settings",
    icon: (
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="2.5" />
        <path d="M10 2.5v2M10 15.5v2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M2.5 10h2M15.5 10h2M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" />
      </svg>
    ),
  },
];

// Owner-only: the agent ops page. Never rendered for Max or the demo.
const opsItem = {
  label: "Agent Ops",
  href: "/admin/ops",
  icon: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="4" width="15" height="11" rx="1.5" />
      <path d="M8.5 7.5v4l3.5-2z" />
    </svg>
  ),
};

interface AdminSidebarProps {
  role: Role;
  userEmail: string;
  companyName: string;
  logoUrl: string | null;
  unread: number;
  drafts: number;
  /** Draft campaigns waiting for approval. */
  approvals?: number;
  /** For the per-user nav order (localStorage key). */
  userId: string;
  /** The order saved on the server, once that's switched on. */
  navOrder: NavKey[] | null;
  /** Icons only, to give the page more room. */
  collapsed: boolean;
  onToggle: () => void;
  /** "setup" is the Main / Setup menu, for people who turned it on; everyone else keeps the classic one. */
  layout?: NavLayout;
  /** Where the setup checklist stands (Main / Setup menu only). */
  setup?: SetupProgress | null;
}

// The real CRM links to the demo deployment so Max can open it in front of a client. The demo itself has no such link.
const demoUrl = process.env.NEXT_PUBLIC_DEMO_MODE === "1" ? null : (process.env.NEXT_PUBLIC_DEMO_URL ?? null);

export default function AdminSidebar({ userEmail, companyName, logoUrl, unread, approvals = 0, userId, navOrder, collapsed, onToggle, layout = "classic", setup = null }: AdminSidebarProps) {
  const grouped = layout === "setup";
  const { order, save } = useNavOrder(userId, navOrder);
  // Reorder mode holds a working copy; Done saves it.
  const [reorder, setDraft] = useState<NavKey[] | null>(null);
  // Reordering needs the labels, so it only runs with the sidebar open.
  const draft = collapsed ? null : reorder;
  const byKey = new Map(crmItems.map((i) => [i.key, i]));
  const ordered = order.map((k) => byKey.get(k)!);
  // Main / Setup menu: Main follows the same saved order, and only Main can be rearranged.
  const main = mainOrder(order);
  const pathname = usePathname();
  const search = useSearchParams();
  // The Inbox badge is incoming mail nobody has opened. Drafts are a folder inside the Inbox.

  function isActive(href: string): boolean {
    if (href.includes("?")) return pathname === href.split("?")[0] && search.get("view") === new URLSearchParams(href.split("?")[1]).get("view");
    if (href === "/admin/dashboard") return pathname === "/admin/dashboard" || pathname === "/admin";
    return pathname.startsWith(href);
  }

  const itemClass = (active: boolean) =>
    `relative flex items-center gap-3 rounded-[var(--radius-sm)] py-2.5 text-[15px] ${collapsed ? "justify-center px-0" : "px-3"} ${
      active
        ? "bg-[var(--color-bg-card)] text-[var(--color-text)] before:absolute before:top-2.5 before:bottom-2.5 before:-left-3 before:w-[3px] before:rounded-r-sm before:bg-[var(--color-steel)]"
        : "text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]"
    }`;

  return (
    <aside
      className={`fixed top-0 left-0 z-40 hidden h-screen flex-col overflow-hidden border-r border-[var(--color-border)] bg-[var(--color-bg-sidebar)] pt-5 pb-3 shell:flex ${
        collapsed ? "w-[68px] px-2" : "w-60 px-3"
      }`}
    >
      {/* Logo: an uploaded company logo wins; otherwise the Launch Control lockup. It shares the row
          with the collapse button and shrinks first, so it can never run past the sidebar's edge. */}
      <div className={`mb-5 flex items-center ${collapsed ? "flex-col gap-3" : "gap-1 pl-2.5"}`}>
        <Link href="/admin/dashboard" aria-label={collapsed ? "Today" : undefined} className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
          {logoUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- uploaded file, not worth next/image's optimization pipeline for a 28px mark */}
              <img src={logoUrl} alt="" className="h-7 w-7 shrink-0 rounded-[var(--radius-sm)] object-cover" />
              {!collapsed && <span className="truncate font-display text-[11px] uppercase tracking-[var(--tracking-signage)] text-[var(--color-steel)]">{companyName}</span>}
            </>
          ) : collapsed ? (
            <BrandMark className="h-6 w-auto shrink-0" />
          ) : (
            // The wordmark on two lines. Michroma is a very wide face: on one line "LAUNCH CONTROL"
            // is wider than the sidebar, which is what ran it over the edge before.
            <>
              <BrandMark className="h-7 w-auto shrink-0" />
              <span className="font-display text-[10.5px] leading-[1.35] tracking-[var(--tracking-signage)] whitespace-nowrap text-[var(--color-steel)] uppercase">
                Launch
                <br />
                Control
              </span>
            </>
          )}
        </Link>
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? "Open the menu" : "Collapse the menu"}
          aria-expanded={!collapsed}
          title={collapsed ? "Open the menu" : "Collapse the menu"}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-sm)] text-[var(--color-text-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]"
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="14" height="12" rx="2" />
            <path d="M8 4v12" />
            <path d={collapsed ? "M11.5 8.5L13 10l-1.5 1.5" : "M13 8.5L11.5 10l1.5 1.5"} />
          </svg>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto" aria-label="CRM">
        {draft ? (
          <NavReorder
            items={draft.map((k) => ({ ...byKey.get(k)!, label: grouped && isMainKey(k) ? (MAIN_ENTRIES[k].shortLabel ?? MAIN_ENTRIES[k].label) : byKey.get(k)!.label, note: !grouped && k === "inbox" ? "+ Drafts" : undefined }))}
            onChange={setDraft}
            onDone={() => {
              save(grouped ? withMainOrder(order, draft) : draft);
              setDraft(null);
            }}
            onReset={() => setDraft(grouped ? reorderableMain(MAIN_KEYS) : [...NAV_KEYS])}
          />
        ) : grouped ? (
          <SidebarGroups main={main} collapsed={collapsed} unread={unread} approvals={approvals} showOps={isOwner(userEmail)} setup={setup} onReorder={() => setDraft(reorderableMain(main))} />
        ) : (
        <ul className="space-y-0.5">
          {ordered.map((item) => {
            const active = isActive(item.href);
            const count = item.href === "/admin/inbox" ? unread : item.href === "/admin/campaigns" ? approvals : 0;
            const countLabel = item.href === "/admin/campaigns" ? "to approve" : "unread";
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  aria-label={count > 0 ? `${item.label}, ${count} ${countLabel}` : collapsed ? item.label : undefined}
                  title={collapsed ? item.label : undefined}
                  className={itemClass(active)}
                >
                  <span className="shrink-0">{item.icon}</span>
                  {!collapsed && item.label}
                  {count > 0 &&
                    (collapsed ? (
                      <span aria-hidden="true" className="absolute top-1 right-1.5 min-w-[18px] rounded-full bg-[var(--color-danger-strong)] px-1 text-center text-[11px] leading-[18px] font-semibold text-[var(--color-on-danger)] tabular">
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : (
                      <span className="ml-auto rounded-full bg-[var(--color-danger-strong)] px-2 text-[13px] leading-5 font-medium text-[var(--color-on-danger)] tabular">{count}</span>
                    ))}
                </Link>
              </li>
            );
          })}
        </ul>
        )}

        {/* The Main / Setup menu has its own foot: Settings is spread across Setup there. */}
        {!grouped && (
        <ul className="mt-6 space-y-0.5">
          {(isOwner(userEmail) ? [opsItem, ...footItems] : footItems).map((item) => (
            <li key={item.href}>
              <Link href={item.href} aria-label={collapsed ? item.label : undefined} title={collapsed ? item.label : undefined} className={itemClass(isActive(item.href))}>
                <span className="shrink-0">{item.icon}</span>
                {!collapsed && item.label}
              </Link>
            </li>
          ))}
        </ul>
        )}
      </nav>

      {/* Signed in as, change password, sign out */}
      {/* The Main / Setup menu keeps this button beside its "Main" heading, where it applies. */}
      {!draft && !collapsed && !grouped && (
        <button
          type="button"
          onClick={() => setDraft(order)}
          className="mt-2 flex items-center gap-3 rounded-[var(--radius-sm)] px-3 py-2 text-[14px] text-[var(--color-text-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]"
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7 4v12M7 4L4 7M7 4l3 3M13 16V4M13 16l-3-3M13 16l3-3" />
          </svg>
          Customize menu
        </button>
      )}
      <div className="mt-3 border-t border-[var(--color-border)] px-1 pt-3">
        {grouped ? (
          // Main / Setup menu: Settings has no menu item of its own, so your name is the way to your own settings.
          <Link
            href="/admin/settings?tab=profile"
            aria-label={`Your profile and preferences, ${userEmail || "signed in"}`}
            title={collapsed ? userEmail || undefined : undefined}
            className={`mb-1 flex items-center gap-2.5 rounded-[var(--radius-sm)] py-1.5 hover:bg-[var(--color-bg-hover)] active:bg-[var(--color-bg-secondary)] ${collapsed ? "justify-center" : "px-2"}`}
          >
            <UserAvatar email={userEmail} />
            {!collapsed && <span className="min-w-0 truncate text-[13px] text-[var(--color-text-muted)]">{userEmail || "Signed in"}</span>}
          </Link>
        ) : (
          <div className={`mb-1 flex items-center gap-2.5 ${collapsed ? "justify-center" : "px-2"}`} title={collapsed ? userEmail || undefined : undefined}>
            <UserAvatar email={userEmail} />
            {!collapsed && <p className="min-w-0 truncate text-[13px] text-[var(--color-text-muted)]">{userEmail || "Signed in"}</p>}
          </div>
        )}
        {demoUrl && !collapsed && (
          <a href={demoUrl} target="_blank" rel="noopener noreferrer" className="mb-1 flex items-center gap-2 rounded-[var(--radius-sm)] px-2 py-2 text-[13px] text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[var(--color-accent)]" />
            Open the client demo
          </a>
        )}
        {!collapsed && (
        <div className="flex">
          <Link href="/admin/update-password" className="flex-1 rounded-[var(--radius-sm)] px-2 py-2 text-[13px] text-[var(--color-text-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]">
            Change password
          </Link>
          <form action="/auth/signout" method="post">
            <button type="submit" className="rounded-[var(--radius-sm)] px-2 py-2 text-[13px] text-[var(--color-text-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]">
              Sign out
            </button>
          </form>
        </div>
        )}
      </div>
    </aside>
  );
}
