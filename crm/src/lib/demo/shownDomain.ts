// Which email domain a page names. Pure, no imports.
//
// The live CRM sends from its configured sending domain and says so. The client demo runs the same
// code for a made-up company (Northline Performance by default), and its pages used to name the
// real configured domain anyway: "Sends from an address at golaunchcontrol.com". In the demo a page
// names the demo company's own domain, taken from the demo's own records, and never the real one.

/** "hello@northlineperformance.com" -> "northlineperformance.com"; null when it isn't an address. */
export function domainOf(address: string | null | undefined): string | null {
  const a = (address ?? "").trim().toLowerCase();
  const at = a.lastIndexOf("@");
  const domain = at > 0 ? a.slice(at + 1) : "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : null;
}

/**
 * The domain to show for "a business address at ...". Live: the configured sending domain. Demo:
 * the domain of the demo company's own addresses (its sending address first, then its contact
 * email), skipping any that are on the real configured domain; null when the demo has none, so the
 * page says it without naming a domain.
 */
export function shownSendingDomain(o: { demo: boolean; configured: string; addresses: readonly (string | null | undefined)[] }): string | null {
  const configured = o.configured.trim().toLowerCase();
  if (!o.demo) return configured || null;
  for (const address of o.addresses) {
    const domain = domainOf(address);
    if (domain && domain !== configured && !domain.endsWith(`.${configured}`)) return domain;
  }
  return null;
}

/**
 * A sign-in address as a page shows it. Live: as it is. Demo: the visitor is signed in with a real
 * account that exists only to open the demo; it is shown at the demo company's domain instead.
 */
export function shownLogin(email: string, demo: boolean, demoDomain: string | null): string {
  if (!demo || !demoDomain) return email;
  const local = email.trim().split("@")[0] || "demo";
  return `${local}@${demoDomain}`;
}
