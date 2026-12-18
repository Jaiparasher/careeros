import { PageLoader, SectionSkeleton } from "@/components/ui/loading";

export default function SettingsLoading() {
  return (
    <PageLoader label="Loading workspace settings" maxWidthClass="max-w-3xl mx-auto" statCards={0}>
      <SectionSkeleton titleWidth="w-44" rows={5} />
    </PageLoader>
  );
}
