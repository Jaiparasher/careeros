import { CardSkeleton, PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function LearningLoading() {
  return (
    <PageLoader label="Loading learning curriculum" maxWidthClass="max-w-5xl mx-auto" statCards={4}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <CardSkeleton lines={3} />
        <CardSkeleton lines={3} />
      </div>
      <SectionSkeleton titleWidth="w-52" rows={5} />
    </PageLoader>
  );
}
