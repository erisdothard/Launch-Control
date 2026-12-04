"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MAIN_ENTRIES, SETUP_CHECKLIST_HREF, SETUP_LIST, type MainKey, type NavEntry } from "@/lib/nav/groups";
import NavIcon, { type NavIconName } from "./NavIcon";
import { useStoredFlag } from "./useStoredFlag";

// The sidebar's menu in the Main / Setup layout (lib/nav/groups.ts): the pages worked in every day,
// then everything that is set up once. Setup folds away, and stays folded for this browser, so the
// daily pages keep the room; it always opens itself for the Setup page you are on.

export interface SetupProgress {
  settled: number;
  total: number;
  complete: boolean;
}

interface SidebarGroupsProps {
  main: MainKey[];
  collapsed: boolean;
  unread: number;
  approvals: number;
  /** The owner's extra page (agent ops). */
  showOps: boolean;
  /** Where the setup checklist stands; null when it couldn't be read. */
  setup: SetupProgress | null;
  /** Start rearranging Main. */
  onReorder: () => void;
}

const SETUP_OPEN_KEY = "lc:nav-setup-open";

function rowClass(active: boolean, collapsed: boolean): string {
  return `relative flex min-h-[36px] items-center gap-2.5 rounded-[var(--radius-sm)] py-1.5 text-[15px] leading-[1.25] transition-colors duration-[var(--duration-fast)] active:bg-[var(--color-bg-secondary)] ${
    collapsed ? "justify-center px-0" : "px-3"
  } ${
    active
      ? "bg-[var(--color-bg-card)] text-[var(--color-text)] before:absolute before:top-2.5 before:bottom-2.5 before:-left-3 before:w-[3px] before:rounded-r-sm before:bg-[var(--color-steel)]"
      : "text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]"
  }`;
}

const GROUP_LABEL = "px-3 text-[14px] font-semibold text-[var(--color-text-dim)]";

function Badge({ count, collapsed }: { count: number; collapsed: boolean }) {
  if (count <= 0) return null;
  return collapsed ? (
    <span aria-hidden="true" className="absolute top-1 right-1.5 min-w-[18px] rounded-full bg-[var(--color-livery-red)] px-1 text-center text-[11px] leading-[18px] font-semibold text-white tabular">
      {count > 99 ? "99+" : count}
    </span>
  ) : (
    <span className="ml-auto rounded-full bg-[var(--color-livery-red)] px-2 text-[13px] leading-5 font-medium text-white tabular">{count}</span>
  );
}

interface RowProps {
  entry: Pick<NavEntry, "label" | "href">;
  icon: NavIconName;
  active: boolean;
  collapsed: boolean;
  count?: number;
  countLabel?: string;
}

function intoView(el: HTMLAnchorElement | null) {
  el?.scrollIntoView({ block: "nearest" });
}

function Row({ entry, icon, active, collapsed, count = 0, countLabel = "" }: RowProps) {
  return (
    <li>
      <Link
        href={entry.href}
        // The menu can be taller than the window: bring the page you're on into view.
        ref={active ? intoView : undefined}
        aria-current={active ? "page" : undefined}
        aria-label={count > 0 ? `${entry.label}, ${count} ${countLabel}` : collapsed ? entry.label : undefined}
        title={collapsed ? entry.label : undefined}
        className={rowClass(active, collapsed)}
      >
        <NavIcon name={icon} className="shrink-0" />
        {!collapsed && <span className="min-w-0">{entry.label}</span>}
        <Badge count={count} collapsed={collapsed} />
      </Link>
    </li>
  );
}

/** The checklist's place in the menu while setup is unfinished: how far along, and the way back to it. */
function ChecklistLink({ setup, active, collapsed }: { setup: SetupProgress; active: boolean; collapsed: boolean }) {
  const label = `Setup checklist, ${setup.settled} of ${setup.total} steps done`;
  if (collapsed) {
    return (
      <Link href={SETUP_CHECKLIST_HREF} aria-current={active ? "page" : undefined} aria-label={label} title={label} className={rowClass(active, true)}>
        <NavIcon name="checklist" className="shrink-0" />
        <span aria-hidden="true" className="absolute top-1.5 right-2.5 h-2 w-2 rounded-full bg-[var(--color-accent)]" />
      </Link>
    );
  }
  return (
    <Link
      href={SETUP_CHECKLIST_HREF}
      aria-current={active ? "page" : undefined}
      aria-label={label}
      className={`group block rounded-[var(--radius-md)] px-3 py-2.5 transition-colors duration-[var(--duration-fast)] active:bg-[var(--color-bg-secondary)] ${
        active ? "bg-[var(--color-bg-secondary)]" : "bg-[var(--color-bg-card)] hover:bg-[var(--color-bg-secondary)]"
      }`}
    >
      <span className="flex items-baseline justify-between gap-2 text-[14px]">
        <span className="font-medium text-[var(--color-text)]">Setup checklist</span>
        <span className="text-[var(--color-text-dim)] tabular">
          {setup.settled} of {setup.total}
        </span>
      </span>
      <span aria-hidden="true" className="mt-2 block h-[3px] overflow-hidden rounded-full bg-[var(--color-border-bright)]">
        <span
          className="block h-full origin-left rounded-full bg-[var(--color-accent)] transition-transform duration-[var(--duration-normal)] ease-[var(--ease-out-expo)]"
          style={{ transform: `scaleX(${setup.total ? setup.settled / setup.total : 0})` }}
        />
      </span>
    </Link>
  );
}

export default function SidebarGroups({ main, collapsed, unread, approvals, showOps, setup, onReorder }: SidebarGroupsProps) {
  const pathname = usePathname();
  const search = useSearchParams();
  const param = (name: string) => search.get(name);
  const [setupOpenSaved, setSetupOpen] = useStoredFlag(SETUP_OPEN_KEY, true);
  const inSetup = pathname === SETUP_CHECKLIST_HREF || SETUP_LIST.some((e) => e.isCurrent(pathname, param));
  // Icons-only has no room for a fold; and the Setup page you're on is never hidden from you.
  const setupOpen = collapsed || inSetup || setupOpenSaved;
  const unfinished = setup && !setup.complete ? setup : null;

  return (
    <>
      {collapsed ? null : (
        <div className="mb-1 flex items-center justify-between">
          <p className={GROUP_LABEL}>Main</p>
          <button
            type="button"
            onClick={onReorder}
            aria-label="Reorder Main"
            title="Reorder Main"
            className="grid h-8 w-8 place-items-center rounded-[var(--radius-sm)] text-[var(--color-text-dim)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)] active:bg-[var(--color-bg-secondary)]"
          >
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M7 4v12M7 4L4 7M7 4l3 3M13 16V4M13 16l-3-3M13 16l3-3" />
            </svg>
          </button>
        </div>
      )}
      <ul className="space-y-0.5" aria-label="Main">
        {main.map((key) => {
          const entry = MAIN_ENTRIES[key];
          const count = key === "inbox" ? unread : key === "campaigns" ? approvals : 0;
          return <Row key={key} entry={entry} icon={key} active={entry.isCurrent(pathname, param)} collapsed={collapsed} count={count} countLabel={key === "campaigns" ? "to approve" : "unread"} />;
        })}
      </ul>

      {collapsed ? (
        <div aria-hidden="true" className="mx-2 my-3 border-t border-[var(--color-border)]" />
      ) : (
        <button
          type="button"
          onClick={() => setSetupOpen(!setupOpenSaved)}
          aria-expanded={setupOpen}
          aria-controls="nav-setup"
          // While you're on a Setup page the group stays open, so there is nothing to fold.
          disabled={inSetup}
          className={`mt-4 mb-1 flex min-h-8 w-full items-center justify-between rounded-[var(--radius-sm)] py-1 text-left transition-colors duration-[var(--duration-fast)] enabled:hover:bg-[var(--color-bg-hover)] enabled:hover:text-[var(--color-text)] enabled:active:bg-[var(--color-bg-secondary)] ${GROUP_LABEL}`}
        >
          Setup
          {!inSetup && (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform duration-[var(--duration-fast)] ${setupOpen ? "rotate-180" : ""}`}>
              <path d="M4 6l4 4 4-4" />
            </svg>
          )}
        </button>
      )}
      <div id="nav-setup">
        {unfinished && (
          <div className="mb-1.5">
            <ChecklistLink setup={unfinished} active={pathname === SETUP_CHECKLIST_HREF} collapsed={collapsed} />
          </div>
        )}
        {setupOpen && (
          <ul className="space-y-0.5" aria-label="Setup">
            {SETUP_LIST.map((entry) => (
              <Row key={entry.key} entry={entry} icon={entry.key} active={entry.isCurrent(pathname, param)} collapsed={collapsed} />
            ))}
          </ul>
        )}
      </div>

      <ul className="mt-5 space-y-0.5 border-t border-[var(--color-border)] pt-3">
        {showOps && <Row entry={{ label: "Agent Ops", href: "/admin/ops" }} icon="ops" active={pathname.startsWith("/admin/ops")} collapsed={collapsed} />}
        <Row entry={{ label: "Activity Log", href: "/admin/activity" }} icon="activity" active={pathname.startsWith("/admin/activity")} collapsed={collapsed} />
      </ul>
    </>
  );
}
