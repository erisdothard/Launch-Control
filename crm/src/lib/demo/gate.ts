// Who may act, decided in one place and with nothing imported, so plain node can test it
// (gate.test.mjs). Two questions:
//
// 1. Is the signed-in person on the team? The live CRM asks the crm_users allowlist with the
//    service role and nothing else: no key, no answer, nobody is let through. The client demo has no
//    service key by design, so there (and only there) the question goes to demo.is_crm_user() as
//    the signed-in demo visitor, the same check the /admin proxy makes on every page.
// 2. Which database client does server-side work run with? The service role when the deployment
//    has it. Without it, the live CRM gets nothing (callers refuse); the demo gets the signed-in
//    visitor's own client, which the demo schema's row rules already let write demo data.
//
// Both demo paths are behind the same flag the rest of the app uses (NEXT_PUBLIC_DEMO_MODE=1, set
// only on the demo deployment). A live deployment never reaches them.

export interface CrmUserChecks {
  /** NEXT_PUBLIC_DEMO_MODE is on for this deployment. */
  demo: boolean;
  /** The signed-in address, or null when nobody is signed in. */
  email: string | null | undefined;
  /** The allowlist asked with the service role; null when the deployment has no service key. */
  allowlisted: ((email: string) => Promise<boolean>) | null;
  /** demo.is_crm_user() asked as the signed-in visitor. Only ever called in demo mode. */
  demoAllowlisted: () => Promise<boolean>;
}

/** The signed-in person's address when they are on the team, else null. */
export async function resolveCrmUser(checks: CrmUserChecks): Promise<string | null> {
  const email = checks.email?.trim().toLowerCase();
  if (!email) return null;
  if (checks.allowlisted) return (await checks.allowlisted(email)) === true ? email : null;
  if (!checks.demo) return null;
  return (await checks.demoAllowlisted()) === true ? email : null;
}

/** A demo seed address's domain (reserved .example, RFC 2606). Never true outside the demo. */
export function isDemoSeedDomain(domain: string, demo: boolean): boolean {
  return demo && /(^|\.)example$/.test(domain.trim().toLowerCase());
}

/**
 * The client server-side work runs with: the service role's, else (demo only) the visitor's.
 * `visitor` is only called when the demo has no service key.
 */
export async function pickAdminClient<T>(service: T | null, demo: boolean, visitor: () => Promise<T | null>): Promise<T | null> {
  if (service) return service;
  return demo ? visitor() : null;
}
