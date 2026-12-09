"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Switch } from "./AutomationSection";
import { saveIntakeSmsSettingsAction, setIntakeSmsAction } from "./smsActions";

// Texting for one intake point (dealer product, step 4): the switch, and the Twilio details it needs.
// Off by default. On, a new lead with SMS consent on file also gets its instant reply by text, and the
// lead page can text them; nobody without consent is ever texted. The switch refuses to go on until
// the server has Twilio keys and the fields below are saved, and the line under it says what's missing.

export interface TextingView {
  enabled: boolean;
  subaccountSid: string;
  fromNumber: string;
  messagingServiceSid: string;
  privacyUrl: string;
  termsUrl: string;
}

interface TextingSettingsProps {
  endpointId: string;
  label: string;
  dealerName: string;
  /** Null until the texting migration is applied. */
  sms: TextingView | null;
  /** Why this deployment can't text (Twilio keys missing, the demo); null when it can. */
  serverNote: string | null;
}

type Note = { text: string; bad: boolean } | null;

function missingLine(form: Omit<TextingView, "enabled">, dealerName: string, serverNote: string | null): string | null {
  const missing = [
    serverNote,
    !dealerName.trim() && "Save a dealer name under Instant reply.",
    !form.fromNumber.trim() && "Add the dealer's texting number (registered for A2P 10DLC).",
    (!form.privacyUrl.trim() || !form.termsUrl.trim()) && "Add links to the dealer's privacy policy and SMS terms.",
  ].filter(Boolean);
  return missing.length ? `Can't turn on yet. ${missing.join(" ")}` : null;
}

export default function TextingSettings({ endpointId, label, dealerName, sms, serverNote }: TextingSettingsProps) {
  const router = useRouter();
  const initial = {
    subaccountSid: sms?.subaccountSid ?? "",
    fromNumber: sms?.fromNumber ?? "",
    messagingServiceSid: sms?.messagingServiceSid ?? "",
    privacyUrl: sms?.privacyUrl ?? "",
    termsUrl: sms?.termsUrl ?? "",
  };
  const [form, setForm] = useState(initial);
  const [on, setOn] = useState(sms?.enabled ?? false);
  const [savedOn, setSavedOn] = useState(sms?.enabled ?? false);
  const [switchNote, setSwitchNote] = useState<Note>(null);
  const [formNote, setFormNote] = useState<Note>(null);
  const [toggling, startToggle] = useTransition();
  const [saving, startSave] = useTransition();
  if (sms && sms.enabled !== savedOn) {
    setSavedOn(sms.enabled);
    setOn(sms.enabled);
  }

  if (!sms) {
    return <p className="mt-4 text-[14.5px] text-[var(--color-text-dim)]">Texting appears here once the database update for it is applied.</p>;
  }

  const dirty = (Object.keys(initial) as (keyof typeof initial)[]).some((k) => form[k] !== initial[k]);
  const missing = on ? null : missingLine(initial, dealerName, serverNote);
  const set = (k: keyof typeof initial) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  function toggle(next: boolean) {
    setSwitchNote(null);
    setOn(next);
    startToggle(async () => {
      const result = await setIntakeSmsAction(endpointId, next);
      if (result.ok) {
        setSwitchNote({ text: next ? "✓ On" : "✓ Off", bad: false });
        router.refresh();
      } else {
        setOn(!next);
        setSwitchNote({ text: result.error, bad: true });
      }
    });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setFormNote(null);
    startSave(async () => {
      const result = await saveIntakeSmsSettingsAction(endpointId, form);
      if (result.ok) {
        setFormNote({ text: "✓ Saved", bad: false });
        router.refresh();
      } else setFormNote({ text: result.error, bad: true });
    });
  }

  const field = (k: keyof typeof initial, title: string, placeholder: string, wide = false) => (
    <label className={`text-sm text-[var(--color-text-dim)] ${wide ? "sm:col-span-2" : ""}`}>
      {title}
      <input className="field mt-1 block" value={form[k]} placeholder={placeholder} maxLength={500} onChange={set(k)} spellCheck={false} />
    </label>
  );

  return (
    <div className={`mt-4 rounded-[var(--radius-md)] p-4 ${on ? "shadow-[inset_0_0_0_1px_var(--color-success)]" : "shadow-[inset_0_0_0_1px_var(--color-border)]"}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-baseline gap-3">
            <span className="text-[17px] font-semibold text-[var(--color-text)]">Texting</span>
            <span className={`font-[family-name:var(--font-display)] text-[10px] tracking-[var(--tracking-signage)] ${on ? "text-[var(--color-success)]" : "text-[var(--color-text-dim)]"}`}>
              {on ? "ON" : "OFF"}
            </span>
          </p>
          <p className="mt-1 text-[14.5px] leading-relaxed text-[var(--color-text-muted)]">
            {on
              ? "A new lead who agreed to texts also gets the instant reply by text, 8 a.m. to 8 p.m. their time, and you can text them from the lead page. Nobody without consent is texted, and STOP ends it at once."
              : "Off: no texts are sent for this dealer. Leads get the email reply only."}
          </p>
          {missing && <p className="mt-2 text-[14.5px] text-[var(--color-text-dim)]">{missing}</p>}
        </div>
        <Switch checked={on} onChange={toggle} label={`Texting for ${label}`} disabled={toggling} />
      </div>
      {switchNote && (
        <p role={switchNote.bad ? "alert" : "status"} className={`mt-2 text-[15px] ${switchNote.bad ? "text-[var(--color-hot)]" : "text-[var(--color-success)]"}`}>
          {switchNote.text}
        </p>
      )}

      <form onSubmit={save} className="mt-4 grid gap-3 border-t border-[var(--color-border)] pt-4 sm:grid-cols-2">
        {field("fromNumber", "Texting number", "(615) 555-0100")}
        {field("messagingServiceSid", "Messaging Service SID (optional)", "MG…")}
        {field("subaccountSid", "Dealer's Twilio subaccount SID (optional)", "AC…", true)}
        {field("privacyUrl", "Privacy policy link", "https://", true)}
        {field("termsUrl", "SMS terms link", "https://", true)}
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="submit" className="btn btn-secondary btn-sm" disabled={saving || !dirty}>
            {saving ? "Saving…" : "Save texting settings"}
          </button>
          {formNote && (
            <span role={formNote.bad ? "alert" : "status"} className={`text-[15px] ${formNote.bad ? "text-[var(--color-hot)]" : "text-[var(--color-success)]"}`}>
              {formNote.text}
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
