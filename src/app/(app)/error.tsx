"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertCircle, RefreshCw, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[CareerOS AppRouteError]", error);
  }, [error]);

  return (
    <div
      role="alert"
      className="max-w-xl mx-auto mt-10 rounded-xl border border-red-900/60 bg-neutral-900 p-6 space-y-4"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-neutral-100">
            Unable to load this workspace right now
          </h2>
          <p className="text-xs text-neutral-400 leading-relaxed">
            A temporary network or data loading error occurred. Your saved progress is safe — retry loading or return to Today.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          onClick={() => reset()}
          className="bg-neutral-100 text-neutral-900 hover:bg-neutral-200 inline-flex items-center gap-1.5"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Try Again
        </Button>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-800 text-xs text-neutral-300 hover:bg-neutral-800 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Today
        </Link>
      </div>
    </div>
  );
}
