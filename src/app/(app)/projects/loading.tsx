import { CardSkeleton, PageLoader } from "@/components/ui/loading";

export default function ProjectsLoading() {
  return (
    <PageLoader label="Loading projects portfolio" statCards={4}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <CardSkeleton lines={4} />
        <CardSkeleton lines={4} />
        <CardSkeleton lines={4} />
        <CardSkeleton lines={4} />
      </div>
    </PageLoader>
  );
}
