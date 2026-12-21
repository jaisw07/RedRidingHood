"use client";

import { useState } from "react";

/**
 * Retry a hunt from the start, with an optional note telling the agent what it got wrong.
 * The note is a lead for the agent, not an order: the verdict still needs this run's own evidence.
 * If the old hunt is still going, retrying stops it first (Stop is final).
 */
export function RetryBox({
  active,
  onRetry,
  onCancel,
}: {
  active: boolean;
  onRetry: (note: string) => Promise<void> | void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onRetry(note.trim());
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor="retry-note" className="text-sm text-bone">
        Retry this run from the start. What went wrong? <span className="text-fog">(optional)</span>
      </label>
      <textarea
        id="retry-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={1000}
        rows={2}
        placeholder="e.g. It's not the code: the cache step looks cold on the first attempt."
        className="w-full resize-y rounded-md border border-line bg-night px-3 py-2 text-sm text-bone outline-none placeholder:text-fog/60 focus:border-moon"
      />
      <p className="text-xs text-fog">
        The agent sees your note and the earlier verdict as a lead to check. Its new verdict still has to cite real
        evidence. Leave it empty for a clean rerun.{active && " This stops the current hunt first, for good."}
      </p>
      <div className="flex gap-2">
        <button
          disabled={busy}
          className="rounded-md bg-blood px-3 py-1.5 text-sm font-semibold text-bone transition-colors hover:bg-ember disabled:opacity-60"
        >
          {busy ? "Starting…" : active ? "Stop and retry" : "Retry from the start"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md px-3 py-1.5 text-sm text-fog transition-colors hover:bg-ash hover:text-bone"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
