import * as React from "react";
import { cn } from "@/lib/utils";

export interface InlineSpinnerProps {
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
  label?: string;
}

const SPINNER_SIZES = {
  xs: "h-3 w-3 border-[1.5px]",
  sm: "h-3.5 w-3.5 border-2",
  md: "h-4 w-4 border-2",
  lg: "h-6 w-6 border-2",
} as const;

export function InlineSpinner({
  size = "sm",
  className,
  label,
}: InlineSpinnerProps) {
  return (
    <span
      className={cn(
        "inline-block shrink-0 rounded-full border-current border-t-transparent animate-spin motion-reduce:animate-none",
        SPINNER_SIZES[size],
        className
      )}
      aria-hidden={label ? undefined : true}
      role={label ? "status" : undefined}
      aria-label={label}
    />
  );
}

export interface ButtonLoaderProps {
  label: string;
  spinnerClassName?: string;
  size?: "xs" | "sm" | "md";
  className?: string;
}

export function ButtonLoader({
  label,
  spinnerClassName,
  size = "sm",
  className,
}: ButtonLoaderProps) {
  return (
    <span className={cn("inline-flex items-center justify-center gap-1.5", className)}>
      <InlineSpinner size={size} className={spinnerClassName} />
      <span>{label}</span>
    </span>
  );
}

export interface CardSkeletonProps {
  className?: string;
  lines?: number;
  showBadge?: boolean;
}

export function CardSkeleton({
  className,
  lines = 3,
  showBadge = true,
}: CardSkeletonProps) {
  return (
    <div
      className={cn(
        "rounded-xl border border-neutral-800/80 bg-neutral-900/50 p-4 space-y-3 animate-pulse motion-reduce:animate-none",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="h-3.5 w-24 rounded bg-neutral-800" />
        {showBadge && <div className="h-5 w-16 rounded-full bg-neutral-800/80" />}
      </div>
      <div className="space-y-2">
        {Array.from({ length: Math.max(1, lines) }).map((_, idx) => (
          <div
            key={idx}
            className={cn(
              "h-3 rounded bg-neutral-800/70",
              idx === 0 ? "w-3/4 bg-neutral-800" : idx === lines - 1 ? "w-1/2" : "w-full"
            )}
          />
        ))}
      </div>
    </div>
  );
}

export interface TableSkeletonProps {
  rows?: number;
  columns?: number;
  className?: string;
}

export function TableSkeleton({
  rows = 6,
  columns = 5,
  className,
}: TableSkeletonProps) {
  return (
    <div
      className={cn(
        "rounded-lg border border-neutral-800 bg-neutral-900/40 overflow-hidden animate-pulse motion-reduce:animate-none",
        className
      )}
    >
      <div className="border-b border-neutral-800 bg-neutral-900/80 px-4 py-3 grid gap-3 grid-cols-5">
        {Array.from({ length: Math.min(6, Math.max(2, columns)) }).map((_, idx) => (
          <div key={idx} className="h-3 rounded bg-neutral-800" />
        ))}
      </div>
      <div className="divide-y divide-neutral-800/70">
        {Array.from({ length: Math.max(1, rows) }).map((_, rowIdx) => (
          <div key={rowIdx} className="px-4 py-3.5 grid gap-3 grid-cols-5 items-center">
            {Array.from({ length: Math.min(6, Math.max(2, columns)) }).map((__, colIdx) => (
              <div
                key={colIdx}
                className={cn(
                  "h-3.5 rounded bg-neutral-800/70",
                  colIdx === 1 ? "w-4/5 bg-neutral-800" : "w-3/5"
                )}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface SectionSkeletonProps {
  titleWidth?: string;
  rows?: number;
  className?: string;
}

export function SectionSkeleton({
  titleWidth = "w-44",
  rows = 4,
  className,
}: SectionSkeletonProps) {
  return (
    <div
      className={cn(
        "rounded-xl border border-neutral-800/80 bg-neutral-900/40 p-5 space-y-4 animate-pulse motion-reduce:animate-none",
        className
      )}
    >
      <div className={cn("h-5 rounded bg-neutral-800", titleWidth)} />
      <div className="space-y-3">
        {Array.from({ length: Math.max(1, rows) }).map((_, row) => (
          <div
            key={row}
            className="h-14 w-full rounded-lg border border-neutral-800/60 bg-neutral-900/60"
          />
        ))}
      </div>
    </div>
  );
}

export interface PageLoaderProps {
  label?: string;
  maxWidthClass?: string;
  statCards?: number;
  children?: React.ReactNode;
}

export function PageLoader({
  label = "Loading page content",
  maxWidthClass = "max-w-7xl mx-auto",
  statCards = 4,
  children,
}: PageLoaderProps) {
  return (
    <div
      className={cn("space-y-6 animate-pulse motion-reduce:animate-none", maxWidthClass)}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <span className="sr-only">Loading...</span>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-800/80 pb-5">
        <div className="space-y-2">
          <div className="h-3.5 w-32 rounded bg-neutral-800/80" />
          <div className="h-7 w-64 max-w-full rounded bg-neutral-800" />
          <div className="h-4 w-96 max-w-full rounded bg-neutral-900" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-9 w-28 rounded-lg bg-neutral-800/70" />
          <div className="h-9 w-28 rounded-lg bg-neutral-800/70" />
        </div>
      </div>

      {statCards > 0 && (
        <div
          className={cn(
            "grid gap-3 sm:gap-4",
            statCards >= 5
              ? "grid-cols-2 sm:grid-cols-5"
              : "grid-cols-2 lg:grid-cols-4"
          )}
        >
          {Array.from({ length: statCards }).map((_, idx) => (
            <CardSkeleton key={idx} lines={2} showBadge={false} />
          ))}
        </div>
      )}

      {children ?? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <SectionSkeleton className="lg:col-span-2" rows={4} />
          <SectionSkeleton titleWidth="w-36" rows={3} />
        </div>
      )}
    </div>
  );
}

export interface CodeExecutionLoaderProps {
  mode: "samples" | "custom" | "submit";
  language: string;
}

export function CodeExecutionLoader({ mode, language }: CodeExecutionLoaderProps) {
  const headline =
    mode === "submit"
      ? `Compiling & grading ${language} solution...`
      : mode === "custom"
        ? `Running ${language} with custom input...`
        : `Running ${language} sample test cases...`;

  const subline =
    mode === "submit"
      ? "Executing against sample and hidden grading test cases inside the isolated sandbox."
      : "Compiling inside the isolated container sandbox and capturing stdout / stderr.";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={headline}
      className="rounded-lg border border-blue-900/60 bg-blue-950/20 p-4 space-y-2.5"
    >
      <div className="flex items-center gap-2.5 text-sm font-medium text-blue-200">
        <InlineSpinner size="md" className="text-blue-400" />
        <span>{headline}</span>
      </div>
      <p className="text-xs text-neutral-400">{subline}</p>
      <div className="h-1 w-full rounded-full bg-neutral-800 overflow-hidden">
        <div className="h-full w-1/3 rounded-full bg-blue-500/70 animate-pulse motion-reduce:animate-none" />
      </div>
    </div>
  );
}
