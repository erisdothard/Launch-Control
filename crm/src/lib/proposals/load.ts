import "server-only";
import { cache } from "react";
import { loadPublicProposal } from "./server";

/** One read per request, shared by generateMetadata and the page. */
export const proposalForToken = cache(loadPublicProposal);
