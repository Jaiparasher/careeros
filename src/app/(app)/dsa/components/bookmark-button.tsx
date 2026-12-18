"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bookmark } from "lucide-react";
import { InlineSpinner } from "@/components/ui/loading";
import { toggleBookmarkAction } from "@/features/dsa/actions";
import { cn } from "@/lib/utils";

interface BookmarkButtonProps {
  questionId: string;
  initialBookmarked?: boolean;
  compact?: boolean;
}

export function BookmarkButton({
  questionId,
  initialBookmarked = false,
  compact = false,
}: BookmarkButtonProps) {
  const router = useRouter();
  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const lockRef = useRef(false);

  useEffect(() => {
    setBookmarked(initialBookmarked);
  }, [initialBookmarked]);

  function handleToggle() {
    if (lockRef.current) return;
    lockRef.current = true;
    const target = !bookmarked;
    setError(null);
    setBookmarked(target);

    startTransition(async () => {
      try {
        const res = await toggleBookmarkAction(questionId, target);
        if (!res.success) {
          setBookmarked(!target);
          setError(res.error);
        } else {
          setBookmarked(res.data.is_bookmarked);
          router.refresh();
        }
      } catch (err) {
        setBookmarked(!target);
        setError(err instanceof Error ? err.message : "Failed to update bookmark.");
      } finally {
        lockRef.current = false;
      }
    });
  }

  return (
    <div className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={handleToggle}
        disabled={isPending}
        aria-pressed={bookmarked}
        aria-label={bookmarked ? "Remove bookmark" : "Bookmark problem"}
        title={error ?? (bookmarked ? "Bookmarked for later" : "Bookmark for later")}
        className={cn(
          "inline-flex items-center gap-1 rounded-md border transition-colors disabled:opacity-50 cursor-pointer",
          compact ? "px-1.5 py-1 text-xs" : "px-2.5 py-1.5 text-xs font-medium",
          bookmarked
            ? "border-amber-600/60 bg-amber-950/40 text-amber-300 hover:bg-amber-950/60"
            : "border-neutral-700 bg-neutral-900 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
        )}
      >
        {isPending ? (
          <InlineSpinner size="sm" />
        ) : (
          <Bookmark className={cn("h-3.5 w-3.5", bookmarked && "fill-amber-400 text-amber-400")} />
        )}
        {!compact && <span>{isPending ? "Saving..." : bookmarked ? "Bookmarked" : "Bookmark"}</span>}
      </button>
      {error && !compact && (
        <span className="text-[11px] text-amber-400 max-w-48 truncate" title={error}>
          {error}
        </span>
      )}
    </div>
  );
}
