"use client";

import * as React from "react";
import { useEffect, useRef, useState, useTransition } from "react";
import { QueryNavLink } from "@/components/ui/query-nav-link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ButtonLoader, InlineSpinner } from "@/components/ui/loading";
import { AlertCircle, CheckCircle2, Save, Search, Star, X } from "lucide-react";
import {
  seedCourseModulesAction,
  seedDefaultTopicsAction,
  updateModuleProgressAction,
  updateTopicAssessmentAction,
} from "@/features/learning/actions";
import { parseValidIsoDatePrefix } from "@/lib/domain/dates";
import type { LearningTopic } from "@/features/learning/service";

interface LearningFilterBarProps {
  categories: Array<{ slug: string; name: string }>;
  initialSearch: string;
  initialCategory: string;
  initialStatus: string;
  initialTrack: string;
}

export function LearningFilterBar({
  categories,
  initialSearch,
  initialCategory,
  initialStatus,
  initialTrack,
}: LearningFilterBarProps) {
  const router = useRouter();
  const [searchValue, setSearchValue] = useState(initialSearch);
  const [categoryValue, setCategoryValue] = useState(initialCategory);
  const [statusValue, setStatusValue] = useState(initialStatus);
  const [trackValue, setTrackValue] = useState(initialTrack);
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);

  const latestRef = useRef({
    q: initialSearch,
    category: initialCategory,
    status: initialStatus,
    track: initialTrack,
  });

  useEffect(() => {
    setSearchValue(initialSearch);
    setCategoryValue(initialCategory);
    setStatusValue(initialStatus);
    setTrackValue(initialTrack);
    latestRef.current = {
      q: initialSearch,
      category: initialCategory,
      status: initialStatus,
      track: initialTrack,
    };
    setPendingUrl(null);
  }, [initialSearch, initialCategory, initialStatus, initialTrack]);

  useEffect(() => {
    if (!pendingUrl) return;
    const t = setTimeout(() => setPendingUrl(null), 12000);
    return () => clearTimeout(t);
  }, [pendingUrl]);

  function applyParams(updates: Partial<typeof latestRef.current>) {
    const merged = {
      ...latestRef.current,
      ...updates,
    };
    latestRef.current = merged;
    if ("q" in updates) setSearchValue(merged.q);
    if ("category" in updates) setCategoryValue(merged.category);
    if ("status" in updates) setStatusValue(merged.status);
    if ("track" in updates) setTrackValue(merged.track);

    const params = new URLSearchParams();
    if (merged.q.trim()) params.set("q", merged.q.trim());
    if (merged.category) params.set("category", merged.category);
    if (merged.status && merged.status !== "all") params.set("status", merged.status);
    if (merged.track && merged.track !== "all") params.set("track", merged.track);

    const qs = params.toString();
    const targetUrl = qs ? `/learning?${qs}` : "/learning";
    setPendingUrl(targetUrl);
    router.push(targetUrl);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    applyParams({ q: searchValue.trim() });
  }

  const hasFilters = Boolean(
    searchValue ||
    categoryValue ||
    (statusValue && statusValue !== "all") ||
    (trackValue && trackValue !== "all") ||
    initialSearch ||
    initialCategory ||
    (initialStatus && initialStatus !== "all") ||
    (initialTrack && initialTrack !== "all")
  );
  const isFiltering = Boolean(pendingUrl);

  return (
    <form
      onSubmit={handleSearchSubmit}
      className="rounded-xl border border-neutral-800 bg-neutral-900/80 p-3.5 space-y-3"
    >
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-neutral-500" />
          <Input
            id="learning-search"
            name="q"
            type="text"
            value={searchValue}
            onChange={(e) => {
              const nextQ = e.target.value;
              setSearchValue(nextQ);
              latestRef.current = { ...latestRef.current, q: nextQ };
            }}
            placeholder="Search modules or topics (e.g. HashMap, Spring Boot Testing, Kafka)..."
            aria-label="Search modules or topics"
            className="pl-9 h-9 text-xs bg-neutral-950 border-neutral-800 text-neutral-100 placeholder:text-neutral-500"
          />
        </div>
        <div className="flex items-center gap-2">
          {isFiltering && (
            <InlineSpinner size="xs" className="text-amber-400" label="Filtering curriculum" />
          )}
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            className="h-9 text-xs bg-neutral-800 hover:bg-neutral-700 text-neutral-100"
          >
            Search
          </Button>
          {hasFilters && (
            <QueryNavLink
              href="/learning"
              onClick={() => {
                setSearchValue("");
                setCategoryValue("");
                setStatusValue("all");
                setTrackValue("all");
                latestRef.current = { q: "", category: "", status: "all", track: "all" };
                setPendingUrl(null);
              }}
              className="inline-flex items-center justify-center rounded-lg h-9 text-xs font-medium text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 px-2.5 transition-colors"
            >
              <X className="h-3.5 w-3.5 mr-1" />
              Clear
            </QueryNavLink>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
        <select
          id="learning-category-filter"
          name="category"
          aria-label="Filter by category"
          value={categoryValue}
          onChange={(e) => applyParams({ category: e.target.value })}
          className="h-8 rounded-md bg-neutral-950 border border-neutral-800 px-2.5 text-neutral-200 focus:outline-none focus:border-amber-500"
        >
          <option value="">All Categories ({categories.length})</option>
          {categories.map((cat) => (
            <option key={cat.slug} value={cat.slug}>
              {cat.name}
            </option>
          ))}
        </select>

        <select
          id="learning-status-filter"
          name="status"
          aria-label="Filter by completion status"
          value={statusValue}
          onChange={(e) => applyParams({ status: e.target.value })}
          className="h-8 rounded-md bg-neutral-950 border border-neutral-800 px-2.5 text-neutral-200 focus:outline-none focus:border-amber-500"
        >
          <option value="all">All Progress States</option>
          <option value="in_progress">In Progress</option>
          <option value="not_started">Not Started</option>
          <option value="completed">Completed</option>
          <option value="revision_due">Revision Due</option>
        </select>

        <select
          id="learning-track-filter"
          name="track"
          aria-label="Filter by learning track"
          value={trackValue}
          onChange={(e) => applyParams({ track: e.target.value })}
          className="h-8 rounded-md bg-neutral-950 border border-neutral-800 px-2.5 text-neutral-200 focus:outline-none focus:border-amber-500"
        >
          <option value="all">All Path Tracks</option>
          <option value="core">Java Backend Core Only</option>
          <option value="supporting">Supporting &amp; Full-Stack Only</option>
        </select>
      </div>
    </form>
  );
}

export function SeedLearningButton({
  kind,
  label,
}: {
  kind: "modules" | "topics";
  label: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const seedLockRef = useRef(false);

  function handleSeed() {
    if (seedLockRef.current) return;
    seedLockRef.current = true;
    setErrorMsg(null);
    startTransition(async () => {
      try {
        const res =
          kind === "modules"
            ? await seedCourseModulesAction()
            : await seedDefaultTopicsAction();

        if (!res.success) {
          setErrorMsg(res.error);
          return;
        }
        router.refresh();
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to initialize learning data.");
      } finally {
        seedLockRef.current = false;
      }
    });
  }

  return (
    <div className="inline-flex flex-col items-start gap-1.5">
      <Button
        type="button"
        size="sm"
        disabled={isPending}
        onClick={handleSeed}
        className="bg-amber-600 hover:bg-amber-500 text-neutral-950 font-semibold text-xs"
      >
        {isPending ? <ButtonLoader size="xs" label="Initializing..." /> : label}
      </Button>
      {errorMsg && (
        <span className="text-xs text-rose-400 flex items-center gap-1">
          <AlertCircle className="h-3.5 w-3.5" />
          {errorMsg}
        </span>
      )}
    </div>
  );
}

export function CourseModuleInlineEditor({
  moduleId,
  initialPercent,
  initialNotes,
}: {
  moduleId: string;
  initialPercent: number;
  initialNotes: string | null;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [percent, setPercent] = useState(initialPercent);
  const [notes, setNotes] = useState(initialNotes ?? "");
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setPercent(initialPercent);
      setNotes(initialNotes ?? "");
    }
  }, [initialPercent, initialNotes, isOpen]);

  if (!isOpen) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setPercent(initialPercent);
          setNotes(initialNotes ?? "");
          setErrorMsg(null);
          setIsOpen(true);
        }}
        className="h-7 px-2.5 text-xs border-neutral-700 bg-neutral-950 text-neutral-300 hover:text-neutral-100"
      >
        Update Progress
      </Button>
    );
  }

  function handleSave() {
    setErrorMsg(null);
    startTransition(async () => {
      try {
        const res = await updateModuleProgressAction({
          moduleId,
          completionPercent: percent,
          notes: notes.trim() ? notes.trim() : null,
        });

        if (!res.success) {
          setErrorMsg(res.error);
          return;
        }

        setIsOpen(false);
        router.refresh();
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to save module progress.");
      }
    });
  }

  return (
    <div className="mt-3 pt-3 border-t border-neutral-800 space-y-2.5">
      {errorMsg && (
        <div className="text-xs text-rose-400 flex items-center gap-1.5" role="alert">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={`mod-pct-${moduleId}`} className="text-xs text-neutral-400">
          Progress ({percent}%):
        </label>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={percent}
          aria-label={`Progress slider (${percent}%)`}
          onChange={(e) => setPercent(Number(e.target.value))}
          className="flex-1 min-w-[120px] accent-amber-500"
        />
        <Input
          id={`mod-pct-${moduleId}`}
          type="number"
          min="0"
          max="100"
          value={percent}
          aria-label="Progress percentage"
          onChange={(e) =>
            setPercent(Math.min(100, Math.max(0, Number(e.target.value) || 0)))
          }
          className="w-16 h-7 text-xs bg-neutral-950 border-neutral-700 text-neutral-100"
        />
      </div>
      <Input
        type="text"
        placeholder="Notes (optional)..."
        aria-label="Module notes"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        className="h-8 text-xs bg-neutral-950 border-neutral-700 text-neutral-200"
      />
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={isPending}
          onClick={handleSave}
          className="h-7 text-xs bg-amber-600 hover:bg-amber-500 text-neutral-950 font-semibold"
        >
          {isPending ? (
            <ButtonLoader size="xs" label="Saving..." />
          ) : (
            <>
              <Save className="h-3 w-3 mr-1" /> Save
            </>
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isPending}
          onClick={() => {
            setPercent(initialPercent);
            setNotes(initialNotes ?? "");
            setErrorMsg(null);
            setIsOpen(false);
          }}
          className="h-7 text-xs text-neutral-400 hover:text-neutral-200"
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

type RevisionScheduleChoice = "keep" | "clear" | "1" | "3" | "7" | "14";

export function TopicAssessmentInlineEditor({
  topic,
  isRevisionDue = false,
}: {
  topic: LearningTopic;
  isRevisionDue?: boolean;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [confidence, setConfidence] = useState<number | null>(topic.confidence_score);
  const [status, setStatus] = useState<LearningTopic["assessment_status"]>(
    topic.assessment_status
  );
  const [ready, setReady] = useState<boolean>(Boolean(topic.interview_ready));
  const [notes, setNotes] = useState<string>(topic.evidence_notes ?? "");
  const [revisionChoice, setRevisionChoice] = useState<RevisionScheduleChoice>("keep");
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedFlag, setSavedFlag] = useState(false);

  const scheduledDate = parseValidIsoDatePrefix(topic.next_revision_at);

  useEffect(() => {
    if (!isOpen) {
      setConfidence(topic.confidence_score);
      setStatus(topic.assessment_status);
      setReady(Boolean(topic.interview_ready));
      setNotes(topic.evidence_notes ?? "");
      setRevisionChoice("keep");
    }
  }, [
    isOpen,
    topic.confidence_score,
    topic.assessment_status,
    topic.interview_ready,
    topic.evidence_notes,
    topic.next_revision_at,
  ]);

  function resetDraft() {
    setConfidence(topic.confidence_score);
    setStatus(topic.assessment_status);
    setReady(Boolean(topic.interview_ready));
    setNotes(topic.evidence_notes ?? "");
    setRevisionChoice("keep");
    setErrorMsg(null);
  }

  if (!isOpen) {
    return (
      <div className="flex items-center gap-2">
        {savedFlag && (
          <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3" /> Saved
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setSavedFlag(false);
            resetDraft();
            setIsOpen(true);
          }}
          className="h-6 text-xs text-neutral-400 hover:text-neutral-100 px-2"
        >
          Assess
        </Button>
      </div>
    );
  }

  function handleSave() {
    setErrorMsg(null);
    startTransition(async () => {
      try {
        let nextRevisionDays: number | null | undefined;
        if (revisionChoice === "clear") {
          nextRevisionDays = null;
        } else if (revisionChoice === "keep") {
          nextRevisionDays = status === "strong" && isRevisionDue ? null : undefined;
        } else {
          nextRevisionDays = Number(revisionChoice);
        }

        const res = await updateTopicAssessmentAction({
          topicId: topic.id,
          confidenceScore: confidence,
          assessmentStatus: status,
          interviewReady: ready,
          evidenceNotes: notes.trim() ? notes.trim() : null,
          nextRevisionDays,
        });

        if (!res.success) {
          setErrorMsg(res.error);
          return;
        }

        setSavedFlag(true);
        setIsOpen(false);
        router.refresh();
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to save assessment.");
      }
    });
  }

  return (
    <div className="w-full mt-2.5 pt-2.5 border-t border-neutral-800 space-y-2.5 text-xs">
      {errorMsg && (
        <div className="text-rose-400 flex items-center gap-1.5" role="alert">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
        <div>
          <span className="text-neutral-400 block mb-1">Confidence (1–5)</span>
          <div className="flex items-center gap-0.5" role="group" aria-label="Confidence score">
            {[1, 2, 3, 4, 5].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setConfidence(val)}
                aria-label={`Confidence ${val}`}
                aria-pressed={confidence === val}
                className={`p-1 rounded ${(confidence ?? 0) >= val
                  ? "text-amber-400"
                  : "text-neutral-600 hover:text-neutral-400"
                  }`}
              >
                <Star
                  className={`h-3.5 w-3.5 ${(confidence ?? 0) >= val ? "fill-amber-400" : ""
                    }`}
                />
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor={`status-${topic.id}`} className="text-neutral-400 block mb-1">
            Assessment Status
          </label>
          <select
            id={`status-${topic.id}`}
            value={status}
            onChange={(e) =>
              setStatus(e.target.value as LearningTopic["assessment_status"])
            }
            className="h-7 w-full rounded bg-neutral-950 border border-neutral-700 px-2 text-neutral-200"
          >
            <option value="not_assessed">Not Assessed</option>
            <option value="needs_work">Needs Work (Revise)</option>
            <option value="progressing">Progressing</option>
            <option value="strong">Strong</option>
          </select>
        </div>

        <div>
          <label htmlFor={`revision-${topic.id}`} className="text-neutral-400 block mb-1">
            Schedule Next Revision
          </label>
          <select
            id={`revision-${topic.id}`}
            value={revisionChoice}
            onChange={(e) => setRevisionChoice(e.target.value as RevisionScheduleChoice)}
            className="h-7 w-full rounded bg-neutral-950 border border-neutral-700 px-2 text-neutral-200"
          >
            <option value="keep">
              {scheduledDate ? `Keep (${scheduledDate})` : "No change"}
            </option>
            <option value="1">Tomorrow (1d)</option>
            <option value="3">In 3 days</option>
            <option value="7">In 7 days</option>
            <option value="14">In 14 days</option>
            <option value="clear">Clear schedule</option>
          </select>
        </div>

        <div className="flex items-center gap-2 pt-4">
          <input
            type="checkbox"
            id={`ready-inline-${topic.id}`}
            checked={ready}
            onChange={(e) => setReady(e.target.checked)}
            className="accent-emerald-500 rounded"
          />
          <label
            htmlFor={`ready-inline-${topic.id}`}
            className="text-neutral-200 font-medium cursor-pointer"
          >
            Interview Ready
          </label>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <Input
          type="text"
          placeholder="Evidence / practice notes..."
          aria-label="Evidence or practice notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="h-7 text-xs bg-neutral-950 border-neutral-700 text-neutral-200 flex-1"
        />
        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            disabled={isPending}
            onClick={handleSave}
            className="h-7 text-xs bg-amber-600 hover:bg-amber-500 text-neutral-950 font-semibold"
          >
            {isPending ? (
              <ButtonLoader size="xs" label="Saving..." />
            ) : (
              <>
                <Save className="h-3 w-3 mr-1" /> Save
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isPending}
            onClick={() => {
              resetDraft();
              setIsOpen(false);
            }}
            className="h-7 text-xs text-neutral-400 hover:text-neutral-200"
          >
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
