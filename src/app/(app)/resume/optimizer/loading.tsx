import { PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function OptimizerLoading() {
  return (
    <PageLoader label="Loading ATS resume optimizer" statCards={2}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <SectionSkeleton titleWidth="w-48" rows={5} />
        <SectionSkeleton titleWidth="w-44" rows={5} />
      </div>
    </PageLoader>
  );
}
