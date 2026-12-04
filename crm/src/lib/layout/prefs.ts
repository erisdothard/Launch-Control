// How each person has their panels: widths they dragged, panels they folded away, column widths in
// the lists. Pure functions and plain constants: the server (first paint), the client (dragging)
// and the tests all read this file. Nothing here touches a cookie or the DOM; see ./client.ts and
// ./server.ts for that.
//
// It lives in one cookie rather than localStorage so the server renders the saved layout on the
// first paint and nothing jumps (the same reason as NAV_COOKIE in src/lib/nav/collapse.ts).

export const LAYOUT_COOKIE = "lc-layout";
export const LAYOUT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** A width in pixels someone can drag between two limits; `def` is the designed width. */
export interface Range {
  min: number;
  max: number;
  def: number;
}

/** Panels with a draggable edge. */
export const PANELS = {
  /** Inbox: the list of conversations beside the reading pane. */
  inboxList: { min: 280, max: 560, def: 336 },
  /** Today: the draft slide-over. */
  todayDraft: { min: 420, max: 820, def: 500 },
  /** Campaign review: how wide the emails run. The default is the full width of the page. */
  reviewMeasure: { min: 560, max: 1600, def: 1600 },
} as const satisfies Record<string, Range>;
export type PanelKey = keyof typeof PANELS;

/** Panels that fold away. */
export const COLLAPSIBLE = ["inboxFolders", "inboxList", "reviewSettings"] as const;
export type CollapseKey = (typeof COLLAPSIBLE)[number];

/** Lists with adjustable columns: the fixed-width columns, left to right. The first column of each
    list (the name) is not here; it takes whatever room is left. */
export const TABLES = {
  leads: [
    { min: 150, max: 380, def: 230 }, // Status
    { min: 110, max: 260, def: 140 }, // Last contact
    { min: 140, max: 420, def: 260 }, // Next step: the column to read first, so it gets room for a sentence
  ],
  customers: [
    { min: 180, max: 480, def: 300 }, // Contact
    { min: 90, max: 220, def: 120 }, // Signed
    { min: 120, max: 240, def: 140 }, // Customer since
  ],
} as const satisfies Record<string, readonly Range[]>;
export type TableKey = keyof typeof TABLES;

export interface LayoutPrefs {
  /** Dragged widths. A panel left at its designed width is absent. */
  widths: Partial<Record<PanelKey, number>>;
  /** Panels folded away. */
  collapsed: CollapseKey[];
  /** Column widths per list. A list left as designed is absent. */
  columns: Partial<Record<TableKey, number[]>>;
}

export const DEFAULT_LAYOUT: LayoutPrefs = { widths: {}, collapsed: [], columns: {} };

/** A width pulled inside its limits and rounded to a whole pixel. Anything not a number is the default. */
export function clampWidth(range: Range, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return range.def;
  return Math.round(Math.min(range.max, Math.max(range.min, value)));
}

export function panelWidth(prefs: LayoutPrefs, key: PanelKey): number {
  return clampWidth(PANELS[key], prefs.widths[key] ?? PANELS[key].def);
}

export function isCollapsed(prefs: LayoutPrefs, key: CollapseKey): boolean {
  return prefs.collapsed.includes(key);
}

export function tableDefaults(key: TableKey): number[] {
  return TABLES[key].map((c) => c.def);
}

/** A list's column widths: the saved ones if they fit this list's shape, else the designed ones. */
export function tableColumns(prefs: LayoutPrefs, key: TableKey): number[] {
  const saved = prefs.columns[key];
  const specs = TABLES[key];
  if (!saved || saved.length !== specs.length) return tableDefaults(key);
  return specs.map((spec, i) => clampWidth(spec, saved[i]));
}

/**
 * Dragging the divider that sits before column `index` by `dx` pixels (right is positive). The
 * divider follows the pointer: the column on its right gives up what the column on its left takes.
 * Before the first column the left neighbour is the name, which simply takes the slack. The move
 * stops where either column would pass a limit, so the two always stay inside their ranges.
 */
export function dragColumn(widths: readonly number[], specs: readonly Range[], index: number, dx: number): number[] {
  if (index < 0 || index >= specs.length || widths.length !== specs.length || !Number.isFinite(dx)) return [...widths];
  const right = specs[index];
  // The right column shrinks by dx (grows when dx is negative).
  let move = Math.min(widths[index] - right.min, Math.max(widths[index] - right.max, dx));
  if (index > 0) {
    const left = specs[index - 1];
    move = Math.min(left.max - widths[index - 1], Math.max(left.min - widths[index - 1], move));
  }
  move = Math.round(move);
  return widths.map((w, i) => (i === index ? w - move : i === index - 1 ? w + move : w));
}

// The cookie format, v1. Only letters, digits and `! . - _`, so it needs no escaping and reads the
// same from document.cookie as from next/headers:
//   v1!w.inboxList-360_todayDraft-540!c.inboxFolders!t.leads-230-140-200
const VERSION = "v1";
const MAX_COOKIE_LENGTH = 600;
const NAME = /^[A-Za-z][A-Za-z0-9]*$/;

const isPanel = (k: string): k is PanelKey => Object.hasOwn(PANELS, k);
const isTable = (k: string): k is TableKey => Object.hasOwn(TABLES, k);
const isCollapse = (k: string): k is CollapseKey => (COLLAPSIBLE as readonly string[]).includes(k);

/** The cookie's value for these preferences. Anything at its designed size is left out. */
export function serialiseLayout(prefs: LayoutPrefs): string {
  const widths = (Object.keys(PANELS) as PanelKey[])
    .filter((k) => prefs.widths[k] !== undefined && clampWidth(PANELS[k], prefs.widths[k]) !== PANELS[k].def)
    .map((k) => `${k}-${clampWidth(PANELS[k], prefs.widths[k])}`);
  const collapsed = COLLAPSIBLE.filter((k) => prefs.collapsed.includes(k));
  const tables = (Object.keys(TABLES) as TableKey[])
    .filter((k) => prefs.columns[k] && tableColumns(prefs, k).some((w, i) => w !== TABLES[k][i].def))
    .map((k) => `${k}-${tableColumns(prefs, k).join("-")}`);
  const parts = [VERSION];
  if (widths.length) parts.push(`w.${widths.join("_")}`);
  if (collapsed.length) parts.push(`c.${collapsed.join("_")}`);
  if (tables.length) parts.push(`t.${tables.join("_")}`);
  return parts.join("!");
}

/**
 * Reads a cookie value back. It never throws and never trusts what it reads: unknown names are
 * dropped, widths are clamped, and anything malformed is the designed layout.
 */
export function parseLayout(raw: string | null | undefined): LayoutPrefs {
  const prefs: LayoutPrefs = { widths: {}, collapsed: [], columns: {} };
  if (typeof raw !== "string" || raw.length > MAX_COOKIE_LENGTH) return prefs;
  const [version, ...sections] = raw.split("!");
  if (version !== VERSION) return prefs;
  for (const section of sections) {
    const kind = section.slice(0, 2);
    const entries = section.slice(2).split("_").filter(Boolean);
    for (const entry of entries) {
      const [name, ...rest] = entry.split("-");
      if (!NAME.test(name)) continue;
      const numbers = rest.map((n) => (/^\d{1,5}$/.test(n) ? Number(n) : Number.NaN));
      if (numbers.some(Number.isNaN)) continue;
      if (kind === "w." && isPanel(name) && numbers.length === 1) {
        const width = clampWidth(PANELS[name], numbers[0]);
        if (width !== PANELS[name].def) prefs.widths[name] = width;
      } else if (kind === "c." && isCollapse(name) && numbers.length === 0) {
        if (!prefs.collapsed.includes(name)) prefs.collapsed.push(name);
      } else if (kind === "t." && isTable(name) && numbers.length === TABLES[name].length) {
        prefs.columns[name] = TABLES[name].map((spec, i) => clampWidth(spec, numbers[i]));
      }
    }
  }
  return prefs;
}

/** One change to the layout, applied to what is already saved. `null` puts a thing back as designed. */
export interface LayoutPatch {
  widths?: Partial<Record<PanelKey, number | null>>;
  collapsed?: Partial<Record<CollapseKey, boolean>>;
  columns?: Partial<Record<TableKey, number[] | null>>;
}

export function mergeLayout(prefs: LayoutPrefs, patch: LayoutPatch): LayoutPrefs {
  const widths = { ...prefs.widths };
  for (const [key, value] of Object.entries(patch.widths ?? {}) as [PanelKey, number | null][]) {
    if (value === null) delete widths[key];
    else widths[key] = clampWidth(PANELS[key], value);
  }
  let collapsed = [...prefs.collapsed];
  for (const [key, on] of Object.entries(patch.collapsed ?? {}) as [CollapseKey, boolean][]) {
    collapsed = collapsed.filter((k) => k !== key);
    if (on) collapsed.push(key);
  }
  const columns = { ...prefs.columns };
  for (const [key, value] of Object.entries(patch.columns ?? {}) as [TableKey, number[] | null][]) {
    if (value === null || value.length !== TABLES[key].length) delete columns[key];
    else columns[key] = TABLES[key].map((spec, i) => clampWidth(spec, value[i]));
  }
  return { widths, collapsed, columns };
}
