import { PageLoader, TableSkeleton } from "@/components/ui/loading";

export default function DSALoading() {
  return (
    <PageLoader label="Loading DSA practice workspace" statCards={5}>
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-8 w-24 rounded-lg bg-neutral-900 border border-neutral-800/80"
          />
        ))}
      </div>
      <TableSkeleton rows={8} columns={5} />
    </PageLoader>
  );
}
