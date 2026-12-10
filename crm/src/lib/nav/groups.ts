// The Main / Setup menu (Max's Nov 25 list, section 10): the pages you work in every day at the top,
// everything you configure once under Setup. Pure helpers: safe on the server and in client
// components. This layout is opt-in per person (lib/prefs/uiPrefs.ts); the classic menu in
// order.ts stays the default and is untouched by anything here.
//
// Every entry points at a page that already exists. Three Setup entries share the Settings page
// (told apart by ?tab=) and three share the Training page (told apart by ?section=), so each one
// carries its own rule for when it is the current page.

import { NAV_KEYS, isNavKey, type NavKey } from "@/lib/nav/order";

export const MAIN_KEYS = ["today", "inbox", "pipeline", "leads", "leadgen", "campaigns", "analytics", "sites", "customers", "calendar", "tasks"] as const;
export type MainKey = (typeof MAIN_KEYS)[number];

export const SETUP_KEYS = ["business", "products", "audiences", "training", "accounts", "sending", "suppression", "integrations", "workspace"] as const;
export type SetupKey = (typeof SETUP_KEYS)[number];

export type GroupKey = MainKey | SetupKey;

/** Reads one query parameter of the current URL (URLSearchParams and Next's read-only copy both fit). */
export type ParamReader = (name: string) => string | null;

export interface NavEntry<K extends string = GroupKey> {
  key: K;
  label: string;
  /** For the phone's tab bar, where a long label would not fit under an icon. */
  shortLabel?: string;
  href: string;
  /** Whether this entry is the page being looked at. */
  isCurrent: (pathname: string, param: ParamReader) => boolean;
}

const under = (path: string) => (pathname: string) => pathname === path || pathname.startsWith(`${path}/`);

function page<K extends string>(key: K, label: string, href: string): NavEntry<K> {
  return { key, label, href, isCurrent: under(href) };
}

/** A tab of the Settings page. `fallback` marks the tab Settings opens on when the URL names none. */
function settingsTab<K extends string>(key: K, label: string, tab: string, fallback = false): NavEntry<K> {
  return {
    key,
    label,
    href: `/admin/settings?tab=${tab}`,
    isCurrent: (pathname, param) => pathname === "/admin/settings" && (param("tab") === tab || (fallback && param("tab") === null)),
  };
}

/** Sections of the Training page that have their own Setup entry. */
const TRAINING_OWN_ENTRY = ["business", "icp"];

function trainingSection<K extends string>(key: K, label: string, section: string): NavEntry<K> {
  return {
    key,
    label,
    href: `/admin/training?section=${section}#${section}`,
    isCurrent: (pathname, param) => pathname === "/admin/training" && param("section") === section,
  };
}

export const MAIN_ENTRIES: Record<MainKey, NavEntry<MainKey>> = {
  today: { key: "today", label: "Today", href: "/admin/dashboard", isCurrent: (pathname) => pathname === "/admin/dashboard" || pathname === "/admin" },
  inbox: { ...page("inbox", "Mailbox & Drafts", "/admin/inbox"), shortLabel: "Mailbox" },
  pipeline: page("pipeline", "Pipeline", "/admin/deals"),
  leads: page("leads", "Contacts", "/admin/leads"),
  leadgen: page("leadgen", "Lead Gen", "/admin/lead-gen"),
  campaigns: page("campaigns", "Campaigns", "/admin/campaigns"),
  sites: page("sites", "Sites", "/admin/sites"),
  analytics: page("analytics", "Analytics", "/admin/analytics"),
  customers: page("customers", "Customers", "/admin/customers"),
  calendar: page("calendar", "Calendar", "/admin/calendar"),
  tasks: page("tasks", "Tasks", "/admin/tasks"),
};

export const SETUP_ENTRIES: Record<SetupKey, NavEntry<SetupKey>> = {
  business: settingsTab("business", "Business Profile", "company"),
  products: trainingSection("products", "Products & Services", "business"),
  audiences: trainingSection("audiences", "Target Audiences", "icp"),
  training: {
    key: "training",
    label: "AI Training & Instructions",
    href: "/admin/training",
    isCurrent: (pathname, param) => pathname === "/admin/training" && !TRAINING_OWN_ENTRY.includes(param("section") ?? ""),
  },
  accounts: settingsTab("accounts", "Email Accounts", "signatures", true),
  sending: settingsTab("sending", "Sending & Follow-up Settings", "autopilot"),
  suppression: page("suppression", "Suppression Lists", "/admin/suppression"),
  integrations: page("integrations", "Integrations", "/admin/integrations"),
  workspace: page("workspace", "Workspace Settings", "/admin/workspace"),
};

/** What each Setup page is for, in a line (the setup checklist page lists them). */
export const SETUP_ABOUT: Record<SetupKey, string> = {
  business: "Your company's name, logo and contact details.",
  products: "What you sell, as the AI describes it in every email.",
  audiences: "Who you sell to, so searches and emails aim at the right businesses.",
  training: "Voice, examples, objections, pricing and corrections the AI learns from.",
  accounts: "The addresses emails go out from, and how each one signs off.",
  sending: "What goes out on its own, how many a day, and when follow-ups happen.",
  suppression: "People and companies that must never be emailed.",
  integrations: "What this CRM is connected to, and whether each connection is working.",
  workspace: "Who has access, and where to find the rest of your settings.",
};

/** Setup is a fixed list: it reads top to bottom in the order you'd set a business up. */
export const SETUP_LIST: NavEntry<SetupKey>[] = SETUP_KEYS.map((k) => SETUP_ENTRIES[k]);

/** The checklist that walks a new person through Setup. */
export const SETUP_CHECKLIST_HREF = "/admin/setup";

export function isMainKey(k: unknown): k is MainKey {
  return typeof k === "string" && (MAIN_KEYS as readonly string[]).includes(k);
}

function sameAsClassicDefault(order: readonly string[]): boolean {
  return order.length === NAV_KEYS.length && order.every((k, i) => k === NAV_KEYS[i]);
}

/**
 * Main, in this person's order. Someone who never rearranged the classic menu gets Main as designed;
 * someone who did keeps their order, with anything their saved list doesn't name put back at its
 * designed place. Keys that aren't Main (the classic menu's Setup pages) are ignored.
 */
export function mainOrder(classicOrder: readonly string[]): MainKey[] {
  if (sameAsClassicDefault(classicOrder)) return [...MAIN_KEYS];
  const kept: MainKey[] = [];
  for (const k of classicOrder) if (isMainKey(k) && !kept.includes(k)) kept.push(k);
  MAIN_KEYS.forEach((k, i) => {
    if (!kept.includes(k)) kept.splice(Math.min(i, kept.length), 0, k);
  });
  return kept;
}

/** The Main entries the saved order can hold a place for (the keys the classic menu also knows). */
export function reorderableMain(main: readonly MainKey[]): NavKey[] {
  return main.filter((k): k is MainKey & NavKey => isNavKey(k));
}

/**
 * The full order to save after Main is rearranged: Main in its new order, then every other key of
 * the previous order where it was, so switching back to the classic menu loses nothing.
 */
export function withMainOrder(previous: readonly NavKey[], main: readonly NavKey[]): NavKey[] {
  const head = main.filter((k, i) => isMainKey(k) && main.indexOf(k) === i);
  const rest = previous.filter((k) => !head.includes(k));
  return [...head, ...rest];
}

/** The entry for the page being looked at, across both groups, or null (the checklist, a lead record's sub-page...). */
export function currentEntry(pathname: string, param: ParamReader): NavEntry | null {
  const all: NavEntry[] = [...MAIN_KEYS.map((k) => MAIN_ENTRIES[k]), ...SETUP_LIST];
  return all.find((e) => e.isCurrent(pathname, param)) ?? null;
}
