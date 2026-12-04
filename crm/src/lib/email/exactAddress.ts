// Looking a person up by email address without letting the address act as a search pattern. Pure,
// no imports. Stored addresses keep whatever case they arrived in, so lookups use a
// case-insensitive LIKE; in a LIKE, "%" and "_" are wildcards, and PostgREST also reads "*" as
// "%", which it gives no way to escape. So: escape what can be escaped, then keep only the rows
// whose address is the same once both are trimmed and lowercased. An address someone typed into a
// public form must never match anyone else's record.

/** The address as a LIKE pattern that matches only itself: "\", "%" and "_" are escaped. */
export function likeLiteral(email: string): string {
  return email.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Same address, ignoring case and surrounding spaces. */
export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim().toLowerCase();
  return x !== "" && x === (b ?? "").trim().toLowerCase();
}

/** The first row whose address is exactly this one; a pattern match alone is never enough. */
export function pickExactAddress<T extends { email: string | null }>(rows: readonly T[] | null | undefined, email: string): T | null {
  return (rows ?? []).find((r) => sameAddress(r.email, email)) ?? null;
}
