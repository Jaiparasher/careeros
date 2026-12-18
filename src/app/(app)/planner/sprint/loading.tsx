import { PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function PlannerSprintLoading() {
  return (
    <PageLoader label="Loading 30-day sprint configurator" maxWidthClass="max-w-5xl mx-auto" statCards={3}>
      <SectionSkeleton titleWidth="w-56" rows={6} />
    </PageLoader>
  );
}
