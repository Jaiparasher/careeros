import { CardSkeleton, PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function PlannerLoading() {
  return (
    <PageLoader label="Loading study planner agenda" statCards={3}>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <SectionSkeleton className="lg:col-span-2" titleWidth="w-48" rows={5} />
        <CardSkeleton lines={4} />
      </div>
    </PageLoader>
  );
}
