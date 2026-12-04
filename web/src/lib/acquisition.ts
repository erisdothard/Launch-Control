/*
  Where a booking came from: the campaign tags on the page address (utm_source, utm_medium,
  utm_campaign, ref) plus the page itself. The booking form reads them in the browser and sends them
  with the form; the server action validates them again and hands them to the CRM, which keeps them
  on the lead (crm/src/lib/leads/acquisition.ts holds the matching caps and has the last word).
*/

import { z } from "zod";

const tag = (max: number) => z.string().trim().min(1).max(max);

export const acquisitionSchema = z.object({
  utm_source: tag(100).optional(),
  utm_medium: tag(100).optional(),
  utm_campaign: tag(150).optional(),
  ref: tag(64)
    .regex(/^[A-Za-z0-9_.-]+$/)
    .optional(),
  landing_page: tag(300)
    .regex(/^\/(?!\/)[^?#]*$/)
    .optional(),
});

export type Acquisition = z.infer<typeof acquisitionSchema>;
export type AcquisitionKey = keyof Acquisition;

const PARAMS = ["utm_source", "utm_medium", "utm_campaign", "ref"] as const;
export const acquisitionKeys = Object.keys(acquisitionSchema.shape) as AcquisitionKey[];

/* Each field stands alone: one bad tag is dropped without losing the others. */
function keepValid(raw: Partial<Record<AcquisitionKey, unknown>>): Acquisition {
  return acquisitionKeys.reduce<Acquisition>((acc, key) => {
    const parsed = acquisitionSchema.shape[key].safeParse(raw[key] ?? undefined);
    return parsed.success && parsed.data ? { ...acc, [key]: parsed.data } : acc;
  }, {});
}

/** Browser side: the tags on this page's address. `search` is location.search, `pathname` location.pathname. */
export function acquisitionFromUrl(search: string, pathname: string): Acquisition {
  const params = new URLSearchParams(search);
  const tags = keepValid(Object.fromEntries(PARAMS.map((key) => [key, params.get(key)])));
  /* The page alone is worth keeping only when the visitor arrived with a tag. */
  return Object.keys(tags).length > 0 ? { ...tags, ...keepValid({ landing_page: pathname }) } : {};
}

/** Server side: the same fields out of the submitted form, validated again. Null when there are none. */
export function readAcquisitionForm(formData: FormData): Acquisition | null {
  const tags = keepValid(Object.fromEntries(acquisitionKeys.map((key) => [key, formData.get(key)])));
  return Object.keys(tags).length > 0 ? tags : null;
}
