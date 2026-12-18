import { PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function OnboardingLoading() {
  return (
    <PageLoader label="Loading onboarding setup" maxWidthClass="max-w-3xl mx-auto" statCards={0}>
      <SectionSkeleton titleWidth="w-48" rows={6} />
    </PageLoader>
  );
}
