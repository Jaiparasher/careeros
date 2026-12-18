import { CardSkeleton, PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function DashboardLoading() {
  return (
    <PageLoader label="Loading Today preparation dashboard" statCards={4}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <CardSkeleton lines={3} />
        <CardSkeleton lines={3} />
        <CardSkeleton lines={3} />
        <CardSkeleton lines={3} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <SectionSkeleton className="lg:col-span-2" titleWidth="w-40" rows={3} />
        <SectionSkeleton titleWidth="w-36" rows={3} />
      </div>
    </PageLoader>
  );
}
