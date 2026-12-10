import localFont from "next/font/local";

// Type families a concept site can be set in, chosen per company by the build's direction step
// (crm/src/lib/proposals/conceptTheme.ts). Self-hosted from the fonts' own releases (licences in
// src/fonts/), so builds never fetch from Google. None of these is a Launch Control brand face.
const publicSans = localFont({ src: "../../../fonts/public-sans-v1.woff2", variable: "--font-c-public-sans", weight: "100 900", style: "normal", display: "swap", preload: false });
const archivo = localFont({ src: "../../../fonts/archivo-v1.woff2", variable: "--font-c-archivo", weight: "100 900", style: "normal", display: "swap", preload: false });
const barlowCondensed = localFont({
  src: [
    { path: "../../../fonts/barlow-condensed-600-v1.woff2", weight: "600", style: "normal" },
    { path: "../../../fonts/barlow-condensed-700-v1.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-c-barlow-condensed",
  display: "swap",
  preload: false,
});
const bitter = localFont({ src: "../../../fonts/bitter-v1.woff2", variable: "--font-c-bitter", weight: "100 900", style: "normal", display: "swap", preload: false });
const sourceSerif = localFont({ src: "../../../fonts/source-serif-4-v1.woff2", variable: "--font-c-source-serif", weight: "200 900", style: "normal", display: "swap", preload: false });

/** The classes that make every concept family available on the concept page's root. */
export const CONCEPT_FONT_CLASSES = [publicSans.variable, archivo.variable, barlowCondensed.variable, bitter.variable, sourceSerif.variable].join(" ");
