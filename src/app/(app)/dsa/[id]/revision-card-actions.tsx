"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, RefreshCw, SkipForward } from "lucide-react";
import { ButtonLoader } from "@/components/ui/loading";
import {
  completeRevisionAction,
  rescheduleRevisionAction,
  skipRevisionAction,
} from "@/features/dsa/actions";
import type { RevisionScheduleRow } from "@/features/dsa/service";

interface RevisionCardActionsProps {
  revision: RevisionScheduleRow;
}

export function RevisionCardActions({ revision }: RevisionCardActionsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeAction, setActiveAction] = useState<"complete" | "skip" | "reschedule" | null>(null);
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [newDate, setNewDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const lockRef = useRef(false);

  function handleComplete() {
    if (lockRef.current) return;
    lockRef.current = true;
    setError(null);
    setActiveAction("complete");
    startTransition(async () => {
      try {
        const res = await completeRevisionAction(revision.id);
        if (!res.success) {
          setError(res.error);
        } else {
          router.refresh();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to complete revision.");
      } finally {
        lockRef.current = false;
        setActiveAction(null);
      }
    });
  }

  function handleSkip() {
    if (lockRef.current) return;
    lockRef.current = true;
    setError(null);
    setActiveAction("skip");
    startTransition(async () => {
      try {
        const res = await skipRevisionAction(revision.id, "Skipped from detail view");
        if (!res.success) {
          setError(res.error);
        } else {
          router.refresh();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to skip revision.");
      } finally {
        lockRef.current = false;
        setActiveAction(null);
      }
    });
  }

  function handleReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!newDate || lockRef.current) return;
    lockRef.current = true;
    setError(null);
    setActiveAction("reschedule");
    startTransition(async () => {
      try {
        const res = await rescheduleRevisionAction(revision.id, {
          new_date: newDate,
        });
        if (!res.success) {
          setError(res.error);
        } else {
          setIsRescheduling(false);
          router.refresh();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to reschedule revision.");
      } finally {
        lockRef.current = false;
        setActiveAction(null);
      }
    });
  }

  const busy = isPending || activeAction !== null;

  return (
    <div className="space-y-2">
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={handleComplete}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md bg-green-700 hover:bg-green-600 px-3 py-1.5 text-xs font-medium text-white transition-colors disabled:opacity-50 cursor-pointer"
        >
          {activeAction === "complete" ? (
            <ButtonLoader label="Completing..." size="sm" />
          ) : (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Mark Complete</span>
            </>
          )}
        </button>

        <button
          onClick={() => setIsRescheduling(!isRescheduling)}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-300 transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Reschedule
        </button>

        <button
          onClick={handleSkip}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-500 transition-colors disabled:opacity-50 cursor-pointer"
        >
          {activeAction === "skip" ? (
            <ButtonLoader label="Skipping..." size="sm" />
          ) : (
            <>
              <SkipForward className="h-3.5 w-3.5" />
              <span>Skip</span>
            </>
          )}
        </button>
      </div>

      {isRescheduling && (
        <form onSubmit={handleReschedule} className="flex items-center gap-2 pt-2">
          <input
            type="date"
            required
            disabled={busy}
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="rounded border border-neutral-700 bg-neutral-800 px-2 py-1 text-xs text-neutral-200 focus:outline-none focus:border-blue-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={busy || !newDate}
            className="rounded bg-blue-600 hover:bg-blue-500 px-2.5 py-1 text-xs text-white transition-colors disabled:opacity-50 cursor-pointer"
          >
            {activeAction === "reschedule" ? (
              <ButtonLoader label="Saving..." size="xs" />
            ) : (
              "Save"
            )}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setIsRescheduling(false)}
            className="text-xs text-neutral-400 hover:text-neutral-200 disabled:opacity-50"
          >
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
