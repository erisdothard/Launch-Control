// The private link's token: /p/<token> and /p/<token>/proposal. 32 random bytes as base64url
// (43 characters), stored on the proposals row and looked up as given. Unguessable rather than signed:
// the link has to keep working after edits and rebuilds, and Max can retire one by building again.
// Pure; the randomness source can be passed in for tests.
import { randomBytes } from "node:crypto";

export const PROPOSAL_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_BYTES = 32;

export function newProposalToken(random: (n: number) => Buffer = randomBytes): string {
  const bytes = random(TOKEN_BYTES);
  if (bytes.length !== TOKEN_BYTES) throw new Error("Proposal token needs 32 random bytes");
  return bytes.toString("base64url");
}

/** True for something shaped like a token; anything else is refused before the database is asked. */
export function isProposalToken(token: unknown): token is string {
  return typeof token === "string" && PROPOSAL_TOKEN.test(token);
}

/** The two public addresses for a token, under the CRM's public base URL. */
export function proposalLinks(base: string, token: string): { concept: string; proposal: string } {
  if (!isProposalToken(token)) throw new Error("Not a proposal token");
  const root = base.replace(/\/+$/, "");
  return { concept: `${root}/p/${token}`, proposal: `${root}/p/${token}/proposal` };
}
