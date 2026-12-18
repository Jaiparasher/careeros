import { CardSkeleton, SectionSkeleton } from "@/components/ui/loading";

export default function InterviewQuestionDetailLoading() {
  return (
    <div
      className="max-w-4xl mx-auto space-y-6 animate-pulse motion-reduce:animate-none"
      role="status"
      aria-live="polite"
      aria-label="Loading interview question details"
    >
      <span className="sr-only">Loading...</span>
      <div className="h-4 w-40 rounded bg-neutral-800" />
      <CardSkeleton lines={4} />
      <SectionSkeleton titleWidth="w-48" rows={5} />
    </div>
  );
}
