import { PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function InterviewStudioLoading() {
  return (
    <PageLoader label="Loading voice interview studio" maxWidthClass="max-w-6xl mx-auto" statCards={4}>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <SectionSkeleton className="lg:col-span-3" titleWidth="w-48" rows={5} />
        <SectionSkeleton className="lg:col-span-2" titleWidth="w-40" rows={4} />
      </div>
    </PageLoader>
  );
}
