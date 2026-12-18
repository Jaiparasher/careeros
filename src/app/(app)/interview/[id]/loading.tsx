import { CardSkeleton, SectionSkeleton } from "@/components/ui/loading";

export default function InterviewSessionLoading() {
  return (
    <div
      className="space-y-5 animate-pulse motion-reduce:animate-none"
      role="status"
      aria-live="polite"
      aria-label="Loading interview session"
    >
      <span className="sr-only">Loading...</span>
      <div className="h-8 w-40 rounded-lg bg-neutral-900 border border-neutral-800" />
      <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="h-5 w-48 rounded bg-neutral-800" />
          <div className="h-6 w-24 rounded-full bg-neutral-800" />
        </div>
        <div className="h-24 rounded-lg bg-neutral-950/70 border border-neutral-800/80" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <SectionSkeleton className="lg:col-span-2" titleWidth="w-44" rows={4} />
        <CardSkeleton lines={5} />
      </div>
    </div>
  );
}
