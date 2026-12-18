import { PageLoader, TableSkeleton } from "@/components/ui/loading";

export default function ApplicationsLoading() {
  return (
    <PageLoader label="Loading job applications tracker" statCards={4}>
      <TableSkeleton rows={6} columns={5} />
    </PageLoader>
  );
}
