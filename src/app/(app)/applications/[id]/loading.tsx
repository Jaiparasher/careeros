import { CardSkeleton, PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function ApplicationDetailLoading() {
  return (
    <PageLoader label="Loading application details" statCards={3}>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <SectionSkeleton className="lg:col-span-2" titleWidth="w-44" rows={4} />
        <CardSkeleton lines={4} />
      </div>
    </PageLoader>
  );
}
