import type { Metadata } from "next";
import { connection } from "next/server";
import { BOOKING_COPY, fill } from "@/lib/booking/copy";
import { loadBookingPage } from "@/lib/booking/server";
import { bookingConsentView } from "@/lib/sms/bookingConsent";
import BookingClient from "./BookingClient";

// The buyer's booking page (dealer product, step 3): /book/<signed token>, linked from the lead's
// instant reply and from each booking email. Public, no login (the proxy only guards /admin): the
// token names one lead and one intake point. Server-rendered every time, so open times are current.

const P = BOOKING_COPY.page;

export const metadata: Metadata = {
  title: P.metaTitle,
  robots: { index: false, follow: false },
  // The token is in the address: never hand it to another site.
  referrer: "no-referrer",
};

interface BookPageProps {
  params: Promise<{ token: string }>;
}

export default async function BookPage({ params }: BookPageProps) {
  await connection();
  const { token } = await params;
  const page = await loadBookingPage(token);
  // Texting on for this dealer: the confirm step shows the optional SMS consent box.
  const smsConsent = page.state === "open" ? await bookingConsentView(token) : null;

  return (
    <main className="mx-auto w-full max-w-[600px] flex-1 px-4 pt-8 pb-16 sm:px-6 sm:pt-14">
      {page.state === "open" ? (
        <BookingClient token={token} page={page} smsConsent={smsConsent} />
      ) : (
        <section aria-labelledby="booking-unavailable" className="card p-6 sm:p-8">
          <h1 id="booking-unavailable" className="text-[24px] font-semibold leading-tight text-[var(--color-text)]">
            {P.unavailableHeading}
          </h1>
          <p className="mt-3 text-[16px] leading-relaxed text-[var(--color-text-muted)]">
            {page.state === "invalid" ? P.invalid : page.state === "closed" ? P.closed : P.notConfigured}
          </p>
          {page.dealerName && <p className="mt-6 text-[14px] text-[var(--color-text-dim)]">{fill(P.footer, { dealer: page.dealerName })}</p>}
        </section>
      )}
    </main>
  );
}
