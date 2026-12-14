export default function AppRouteLoading() {
  return (
    <div
      className="space-y-6 animate-pulse"
      role="status"
      aria-label="Loading page content"
    >
      <span className="sr-only">Loading...</span>

      {/* Page Header Skeleton */}
      <div className="space-y-2">
        <div className="h-3.5 w-32 rounded bg-neutral-800/80" />
        <div className="h-7 w-64 max-w-full rounded bg-neutral-800" />
        <div className="h-4 w-96 max-w-full rounded bg-neutral-900" />
      </div>

      {/* Summary Cards Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="rounded-xl border border-neutral-800/80 bg-neutral-900/50 p-4 space-y-2.5"
          >
            <div className="h-3 w-20 rounded bg-neutral-800/80" />
            <div className="h-6 w-14 rounded bg-neutral-800" />
            <div className="h-2.5 w-24 rounded bg-neutral-900" />
          </div>
        ))}
      </div>

      {/* Main Content Area Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-neutral-800/80 bg-neutral-900/40 p-5 space-y-4">
          <div className="h-5 w-44 rounded bg-neutral-800" />
          <div className="space-y-3">
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-14 w-full rounded-lg border border-neutral-800/60 bg-neutral-900/60"
              />
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-800/80 bg-neutral-900/40 p-5 space-y-3">
          <div className="h-5 w-36 rounded bg-neutral-800" />
          <div className="h-24 w-full rounded-lg bg-neutral-900/70" />
          <div className="h-24 w-full rounded-lg bg-neutral-900/70" />
        </div>
      </div>
    </div>
  );
}
