// Small helpers the demo seed files share (seed.ts, seedOutreach.ts).

export const MIN = 60_000;
export const H = 60 * MIN;
export const D = 24 * H;
export const DEMO_USER = "demo@golaunchcontrol.com";

export const ago = (now: Date, ms: number): string => new Date(now.getTime() - ms).toISOString();

/** The rows a write returned, or a thrown sentence saying which write failed. */
export function must<T>(result: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (result.error || result.data == null) throw new Error(`Couldn't write ${what}: ${result.error?.message ?? "no rows"}`);
  return result.data;
}

/** What every seeded row hangs off: the clock, the demo company and its one sending address. */
export interface World {
  now: Date;
  name: string;
  address: string;
  accountId: string;
}
