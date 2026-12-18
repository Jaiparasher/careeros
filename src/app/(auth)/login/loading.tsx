import { InlineSpinner } from "@/components/ui/loading";

export default function LoginLoading() {
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center bg-neutral-950 p-4 text-neutral-100"
      role="status"
      aria-live="polite"
      aria-label="Loading sign-in screen"
    >
      <div className="w-full max-w-md rounded-xl border border-neutral-800 bg-neutral-900 p-6 space-y-5 animate-pulse motion-reduce:animate-none">
        <div className="flex flex-col items-center gap-2">
          <div className="h-12 w-12 rounded-xl bg-neutral-800 flex items-center justify-center">
            <InlineSpinner size="md" className="text-neutral-400" />
          </div>
          <div className="h-6 w-40 rounded bg-neutral-800" />
          <div className="h-4 w-56 rounded bg-neutral-800/70" />
        </div>
        <div className="space-y-3">
          <div className="h-10 rounded-lg bg-neutral-800/70" />
          <div className="h-10 rounded-lg bg-neutral-800/70" />
          <div className="h-10 rounded-lg bg-neutral-700" />
        </div>
      </div>
    </div>
  );
}
