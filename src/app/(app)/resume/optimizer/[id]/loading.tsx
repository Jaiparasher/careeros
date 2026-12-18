import { SectionSkeleton } from "@/components/ui/loading";

export default function OptimizerWorkspaceLoading() {
  return (
    <div
      className="space-y-4 animate-pulse motion-reduce:animate-none"
      role="status"
      aria-live="polite"
      aria-label="Loading ATS optimizer workspace"
    >
      <span className="sr-only">Loading...</span>
      <div className="h-14 rounded-xl border border-neutral-800 bg-neutral-900/70" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionSkeleton titleWidth="w-40" rows={8} />
        <SectionSkeleton titleWidth="w-36" rows={8} />
      </div>
    </div>
  );
}
