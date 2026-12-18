import { CardSkeleton, PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function ResumeAnalysisDetailLoading() {
  return (
    <PageLoader label="Loading resume analysis report" maxWidthClass="max-w-5xl mx-auto" statCards={3}>
      <CardSkeleton lines={4} />
      <SectionSkeleton titleWidth="w-48" rows={5} />
    </PageLoader>
  );
}
