// What every CRM user is told about sending health (Max's Nov 25 list, section 5): whether the
// safety check has stopped outgoing email and why, and whether the sending domain's SPF, DKIM and
// DMARC records pass. Pure, no imports: turns what the worker stored (agent_runs.evidence for the
// Guardian, the "deliverability" heartbeat for the DNS check) into plain sentences.
//
// Clearing a stop stays with the owner (Ops); this only makes it visible.

/** Microsoft 365 sends no spam-complaint reports, so there is no complaint number to show. */
export const NO_COMPLAINT_FEED =
  "Microsoft 365 does not tell senders when someone marks an email as spam, so there is no complaint count. Bounces and unsubscribes are the warning signs the CRM watches instead.";

interface GuardianCheck {
  check?: unknown;
  halts?: unknown;
  ok?: unknown;
  [key: string]: unknown;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function checkWords(c: GuardianCheck): string | null {
  switch (c.check) {
    case "bounce_rate": {
      const bad = (num(c.failed) ?? 0) + (num(c.bounced_after_send) ?? 0);
      const sends = num(c.sends);
      return sends ? `Too many emails bounced: ${bad} of the last ${sends} could not be delivered.` : "Too many emails bounced.";
    }
    case "mailbox_cap": {
      const count = num(c.count);
      const cap = num(c.cap);
      return count !== null && cap !== null ? `A sending address went over its daily limit (${count} sent, limit ${cap}).` : "A sending address went over its daily limit.";
    }
    case "follow_up_cap": {
      const count = num(c.count);
      const cap = num(c.cap);
      return count !== null && cap !== null ? `More automatic follow-ups went out than the daily limit allows (${count} sent, limit ${cap}).` : "More automatic follow-ups went out than the daily limit allows.";
    }
    case "suppressions": {
      const n = num(c.suppressed_pending);
      return n ? `${n} queued ${n === 1 ? "email was" : "emails were"} addressed to people who unsubscribed or bounced.` : "A queued email was addressed to someone who unsubscribed or bounced.";
    }
    case "footer_address":
      return "The company's postal address is missing from Settings.";
    default:
      return null;
  }
}

/** Why the Guardian stopped sending, as sentences, from its stored evidence. [] when it doesn't say. */
export function haltReasons(evidence: unknown): string[] {
  const checks = evidence && typeof evidence === "object" && Array.isArray((evidence as { checks?: unknown }).checks) ? ((evidence as { checks: GuardianCheck[] }).checks) : [];
  const out: string[] = [];
  for (const c of checks) {
    if (!c || typeof c !== "object" || c.halts !== true) continue;
    const words = checkWords(c);
    if (words && !out.includes(words)) out.push(words);
  }
  return out;
}

export type DnsState = "pass" | "fail" | "unknown";

export interface DnsLine {
  /** SPF, DKIM, DMARC. */
  label: string;
  state: DnsState;
  /** What the record does, for someone who has never heard of it. */
  what: string;
  /** What is wrong, when it fails. */
  detail: string;
}

export interface DnsStatus {
  domain: string;
  checkedAt: string | null;
  lines: DnsLine[];
  /** No result stored yet (the worker hasn't run the check). */
  never: boolean;
}

const stateOf = (v: unknown): DnsState => (v === true ? "pass" : v === false ? "fail" : "unknown");

/** The sending domain's records from the worker's "deliverability" heartbeat detail. */
export function dnsStatus(detail: unknown): DnsStatus {
  const d = (detail && typeof detail === "object" ? detail : {}) as Record<string, unknown>;
  const results = (d.dns && typeof d.dns === "object" ? d.dns : {}) as Record<string, unknown>;
  const details = (d.dns_details && typeof d.dns_details === "object" ? d.dns_details : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof details[key] === "string" ? (details[key] as string) : "");
  // Microsoft rotates between two DKIM keys; both have to be there.
  const dkim = [stateOf(results["dkim-selector1"]), stateOf(results["dkim-selector2"])];
  const dkimState: DnsState = dkim.includes("fail") ? "fail" : dkim.every((s) => s === "pass") ? "pass" : "unknown";
  const dkimDetail = results["dkim-selector1"] === false ? text("dkim-selector1") : results["dkim-selector2"] === false ? text("dkim-selector2") : "";
  const lines: DnsLine[] = [
    { label: "SPF", state: stateOf(results.spf), what: "Says which mail servers may send as the domain.", detail: results.spf === false ? text("spf") : "" },
    { label: "DKIM", state: dkimState, what: "Signs every email so it can't be forged.", detail: dkimDetail },
    { label: "DMARC", state: stateOf(results.dmarc), what: "Tells other mail providers what to do with email that fails the first two.", detail: results.dmarc === false ? text("dmarc") : "" },
  ];
  const checkedAt = typeof d.dns_checked_at === "string" ? d.dns_checked_at : null;
  return { domain: typeof d.dns_domain === "string" ? d.dns_domain : "", checkedAt, lines, never: !checkedAt };
}

/** One sentence on the domain's records. */
export function dnsSummary(s: DnsStatus): string {
  if (s.never) return "The domain's sending records have not been checked yet.";
  const failing = s.lines.filter((l) => l.state === "fail").map((l) => l.label);
  const unknown = s.lines.filter((l) => l.state === "unknown").map((l) => l.label);
  const domain = s.domain || "the sending domain";
  const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);
  if (failing.length) return `${list(failing)} ${failing.length === 1 ? "is" : "are"} not set up correctly for ${domain}. Email may land in spam until it is fixed.`;
  if (unknown.length) return `${list(unknown)} could not be checked for ${domain} last time. The rest pass.`;
  return `SPF, DKIM and DMARC all pass for ${domain}.`;
}

export interface HealthCounts {
  /** Emails sent (or refused on the spot) in the window. */
  sends: number;
  bounces: number;
  unsubscribes: number;
}

/** "3 of 120 bounced (2.5%)": a share in words, or the bare count when nothing was sent. */
export function rateWords(n: number, of: number): string {
  if (of <= 0) return `${n}`;
  const percent = (n / of) * 100;
  return `${n} of ${of} (${percent >= 10 || percent === 0 ? Math.round(percent) : percent.toFixed(1)}%)`;
}
