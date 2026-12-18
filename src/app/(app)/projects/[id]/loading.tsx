import { PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function ProjectDetailLoading() {
  return (
    <PageLoader label="Loading project workspace" statCards={3}>
      <SectionSkeleton titleWidth="w-48" rows={5} />
    </PageLoader>
  );
}
