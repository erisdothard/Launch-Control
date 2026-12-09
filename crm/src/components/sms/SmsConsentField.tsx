"use client";

import { smsConsentWording, type ConsentWordingInput } from "@/lib/sms/consentWording";

// The SMS consent checkbox for any form that takes a phone number: separate, optional and UNCHECKED
// by default (Twilio 30925/30909, Fisher Phillips), placed directly above the submit button, with the
// full disclosure beside it in the form's own body size (not tucked under the button in fine print:
// Barrera v. Guaranteed Rate). The text comes from lib/sms/consentWording.ts, the same function the
// server uses to store what was shown. Forms: the booking page (app/book/[token]); a website form
// posting to /api/inquiry sends the same wording as smsConsent.wording when the box is ticked.

interface SmsConsentFieldProps extends ConsentWordingInput {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

export default function SmsConsentField({ brand, privacyUrl, termsUrl, checked, onChange, disabled }: SmsConsentFieldProps) {
  const sentence = smsConsentWording({ brand });
  return (
    <div className="flex items-start gap-3">
      <input
        id="sms-consent"
        name="smsConsent"
        type="checkbox"
        className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-steel)]"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={privacyUrl || termsUrl ? "sms-consent-links" : undefined}
      />
      <div className="min-w-0 text-[14.5px] leading-relaxed text-[var(--color-text)]">
        <label htmlFor="sms-consent">{sentence}</label>
        {(privacyUrl || termsUrl) && (
          <p id="sms-consent-links" className="mt-1 flex flex-wrap gap-x-3">
            {privacyUrl && (
              <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                Privacy Policy
              </a>
            )}
            {termsUrl && (
              <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                SMS Terms
              </a>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
