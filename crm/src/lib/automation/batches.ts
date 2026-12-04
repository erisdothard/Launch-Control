// automation_settings.agent_batches_per_day: how many batches of new first emails the Outreach
// Writer may make in a team day, and how many may wait for approval at once. The same range the
// database allows (check between 1 and 6, migration 20261203000001) and the worker clamps to
// (tools/leadgen/leadgen/outreach_writer.py MIN_BATCHES_PER_DAY / MAX_BATCHES_PER_DAY). Pure, so the
// settings screen, the server action and the node tests share it.

export const AGENT_BATCHES_MIN = 1;
export const AGENT_BATCHES_MAX = 6;
export const AGENT_BATCHES_DEFAULT = 3;
export const AGENT_BATCHES_ERROR = `Pick ${AGENT_BATCHES_MIN} to ${AGENT_BATCHES_MAX} batches.`;

/** A whole number in range, as the server action accepts it. Nothing is rounded or clamped here. */
export function isAgentBatches(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= AGENT_BATCHES_MIN && value <= AGENT_BATCHES_MAX;
}

/** What the database row holds, read the way the worker reads it: out of range is pulled in, junk is the default. */
export function readAgentBatches(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return AGENT_BATCHES_DEFAULT;
  return Math.min(Math.max(Math.trunc(n), AGENT_BATCHES_MIN), AGENT_BATCHES_MAX);
}
