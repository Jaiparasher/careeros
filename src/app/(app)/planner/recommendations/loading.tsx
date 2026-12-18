import { CardSkeleton, PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function PlannerRecommendationsLoading() {
  return (
    <PageLoader label="Loading adaptive study advisor" maxWidthClass="max-w-5xl mx-auto" statCards={2}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <CardSkeleton lines={4} />
        <CardSkeleton lines={4} />
      </div>
      <SectionSkeleton titleWidth="w-44" rows={4} />
    </PageLoader>
  );
}
