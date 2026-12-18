import { PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function InterviewQuestionsLoading() {
  return (
    <PageLoader label="Loading interview question bank" maxWidthClass="max-w-6xl mx-auto" statCards={4}>
      <SectionSkeleton titleWidth="w-52" rows={6} />
    </PageLoader>
  );
}
