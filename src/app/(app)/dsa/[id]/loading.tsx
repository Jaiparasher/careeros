import { CardSkeleton, SectionSkeleton } from "@/components/ui/loading";

export default function DSADetailLoading() {
  return (
    <div
      className="max-w-7xl mx-auto space-y-6 animate-pulse motion-reduce:animate-none"
      role="status"
      aria-live="polite"
      aria-label="Loading DSA problem workspace"
    >
      <span className="sr-only">Loading...</span>
      <div className="h-4 w-36 rounded bg-neutral-800" />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-800 pb-5">
        <div className="space-y-2">
          <div className="h-7 w-72 max-w-full rounded bg-neutral-800" />
          <div className="h-4 w-32 rounded bg-neutral-900" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-28 rounded-lg bg-neutral-800/80" />
          <div className="h-9 w-36 rounded-lg bg-neutral-800/80" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 space-y-4">
          <SectionSkeleton titleWidth="w-44" rows={5} />
          <CardSkeleton lines={4} showBadge={false} />
        </div>
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 overflow-hidden">
            <div className="h-11 border-b border-neutral-800 bg-neutral-900 px-4 flex items-center justify-between">
              <div className="h-6 w-28 rounded bg-neutral-800" />
              <div className="h-6 w-36 rounded bg-neutral-800" />
            </div>
            <div className="h-[440px] p-4 space-y-3 bg-neutral-950/80">
              {[0, 1, 2, 3, 4, 5, 6].map((line) => (
                <div
                  key={line}
                  className="h-3.5 rounded bg-neutral-800/70"
                  style={{ width: `${55 + ((line * 13) % 35)}%` }}
                />
              ))}
            </div>
            <div className="h-12 border-t border-neutral-800 bg-neutral-900 px-4 flex items-center justify-end gap-2">
              <div className="h-8 w-24 rounded bg-neutral-800" />
              <div className="h-8 w-24 rounded bg-neutral-800" />
            </div>
          </div>
          <SectionSkeleton titleWidth="w-48" rows={2} />
        </div>
      </div>
    </div>
  );
}
