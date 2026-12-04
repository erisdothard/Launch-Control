"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createDealAction } from "../actions";

const inputClass =
  "field";
const labelClass = "mb-1.5 block text-sm font-medium text-[var(--color-text-muted)]";

export default function NewDealForm() {
  const router = useRouter();
  const [businessName, setBusinessName] = useState("");
  const [value, setValue] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!businessName.trim()) {
      setError("Business name is required.");
      return;
    }
    setError(null);
    setPending(true);
    await createDealAction({ businessName, value: Number(value) || 0, notes, fromLeadId: null });
    router.push("/admin/deals");
  }

  return (
    <form onSubmit={handleSubmit} className="card max-w-xl space-y-5 p-6">
      {error && <div role="alert" className="rounded-[var(--radius-md)] bg-[var(--color-hot-soft)] px-4 py-3 text-[15px] text-[var(--color-hot)]">{error}</div>}

      <div>
        <label htmlFor="businessName" className={labelClass}>
          Business name
        </label>
        <input
          id="businessName"
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
          required
          className={inputClass}
          placeholder="Acme HVAC"
        />
      </div>

      <div>
        <label htmlFor="value" className={labelClass}>
          Deal value ($)
        </label>
        <input
          id="value"
          type="number"
          min="0"
          step="1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={inputClass}
          placeholder="5000"
        />
      </div>

      <div>
        <label htmlFor="notes" className={labelClass}>
          Notes
        </label>
        <textarea
          id="notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={4}
          className={inputClass}
          placeholder="Anything worth remembering about this deal"
        />
      </div>

      <div className="flex gap-3">
        <button
          type="submit"
          disabled={pending}
          className="btn btn-primary"
        >
          {pending ? "Adding..." : "Add Deal"}
        </button>
        <button
          type="button"
          onClick={() => router.back()}
          className="btn btn-secondary"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
