"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import LocalDate from "@/components/admin/LocalDate";
import type { LeadTexting } from "@/lib/store/sms";
import { sendLeadTextAction } from "./textActions";

// The lead's text thread (dealer product, step 4) and a box to text them. Shown only on a lead that
// came in through a dealer's intake address (or already has texts). The box says plainly why it
// can't send when it can't (texting off, no consent, opted out); the server checks everything again.

const DATE: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
const SOFT_MAX = 320;

const KIND_LABEL: Record<string, string> = {
  automated: "Automated",
  confirmation: "Opt-out confirmation",
  help: "HELP reply",
};

const CONSENT_SOURCE: Record<string, string> = {
  web_form: "the website form",
  booking_page: "the booking page",
  lead_source: "the lead source",
  texted_first: "texting first",
  inquiry_api: "the website form",
};

interface TextsPanelProps {
  leadId: string;
  texting: LeadTexting;
  /** Why nothing can be sent from this page right now, or null. */
  blocked: string | null;
}

export default function TextsPanel({ leadId, texting, blocked }: TextsPanelProps) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [pending, start] = useTransition();
  const { messages, consent, optedOut, endpoint } = texting;

  function send(e: React.FormEvent) {
    e.preventDefault();
    setNote(null);
    start(async () => {
      const result = await sendLeadTextAction(leadId, body);
      if (result.ok) {
        setBody("");
        setNote({ text: "✓ Sent", bad: false });
        router.refresh();
      } else setNote({ text: result.error, bad: true });
    });
  }

  const consentLine = optedOut
    ? `Opted out${optedOut.word ? ` ("${optedOut.word}")` : ""}. No texts go to this number.`
    : consent
      ? `Agreed to texts through ${CONSENT_SOURCE[consent.source] ?? consent.source}.`
      : "No text consent on file for this number.";

  return (
    <section id="texts" aria-labelledby="texts-heading" className="card mt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-5 sm:px-7 sm:pt-6">
        <h2 id="texts-heading" className="text-[17px] font-semibold text-[var(--color-text)]">
          Texts
        </h2>
        <p className={`text-[15px] ${optedOut ? "text-[var(--color-hot)]" : "text-[var(--color-text-muted)]"}`}>{consentLine}</p>
      </div>

      <div className="px-5 sm:px-7">
        {messages.length === 0 ? (
          <p className="py-6 text-[16px] text-[var(--color-text-muted)]">No texts yet{endpoint?.dealerName ? ` with ${endpoint.dealerName}` : ""}.</p>
        ) : (
          <ol className="flex flex-col gap-3 py-5" aria-label="Text messages">
            {messages.map((m) => (
              <li key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-[var(--radius-md)] px-4 py-2.5 text-[15.5px] leading-relaxed ${
                    m.direction === "out" ? "bg-[var(--color-bg-secondary)] text-[var(--color-text)]" : "text-[var(--color-text)] shadow-[inset_0_0_0_1px_var(--color-border-bright)]"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className="mt-1 text-[13px] text-[var(--color-text-dim)]">
                    <LocalDate iso={m.createdAt} options={DATE} />
                    {m.direction === "out" && (
                      <>
                        {" · "}
                        {KIND_LABEL[m.kind] ?? m.sentBy ?? "Sent"}
                        {" · "}
                        <span className={m.status === "failed" || m.status === "undelivered" ? "text-[var(--color-hot)]" : undefined}>{m.status}</span>
                      </>
                    )}
                  </p>
                  {m.error && <p className="mt-1 text-[13px] text-[var(--color-hot)]">{m.error}</p>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      <form onSubmit={send} className="border-t border-[var(--color-border)] px-5 pt-4 pb-5 sm:px-7">
        {blocked ? (
          <p className="text-[15px] text-[var(--color-text-muted)]">{blocked}</p>
        ) : (
          <>
            <label htmlFor="text-body" className="text-sm text-[var(--color-text-dim)]">
              Text {endpoint?.dealerName ? `as ${endpoint.dealerName}` : "them"}
            </label>
            <textarea
              id="text-body"
              className="field mt-1 block min-h-[88px]"
              value={body}
              maxLength={1600}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Short and plain. The first text to a number gets the dealer's name and the STOP line added."
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="submit" className="btn btn-secondary btn-sm" disabled={pending || !body.trim()}>
                {pending ? "Sending…" : "Send text"}
              </button>
              <span className={`text-[14px] tabular ${body.length > SOFT_MAX ? "text-[var(--color-hot)]" : "text-[var(--color-text-dim)]"}`}>{body.length} characters</span>
              {note && (
                <span role={note.bad ? "alert" : "status"} className={`text-[15px] ${note.bad ? "text-[var(--color-hot)]" : "text-[var(--color-success)]"}`}>
                  {note.text}
                </span>
              )}
            </div>
          </>
        )}
      </form>
    </section>
  );
}
