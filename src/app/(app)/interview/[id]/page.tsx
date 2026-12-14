import { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getRequestUser } from "@/lib/supabase/server";
import { MockInterviewService } from "@/features/interview/mock-interview-service";
import { InterviewWorkspace } from "../components/interview-workspace";
import { InterviewResultsView } from "../components/interview-results-view";
import { Button } from "@/components/ui/button";

interface PageProps {
  params: Promise<{
    id: string;
  }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  return {
    title: "Interview Practice Workspace | CareerOS",
    description: `Structured verbal articulation and rubric evaluation session ${id}`,
  };
}

export default async function MockInterviewSessionPage({ params }: PageProps) {
  const [{ id }, { supabase, user }] = await Promise.all([
    params,
    getRequestUser(),
  ]);

  if (!user) {
    redirect("/login");
  }

  const service = new MockInterviewService(supabase);
  const session = await service.getSession(user.id, id);

  if (!session) {
    notFound();
  }

  // Enrich questions with linked question_type for adaptive Batch 3.3 articulation frameworks
  const bankIds = Array.from(
    new Set(
      (session.questions ?? [])
        .map((q) => q.question_bank_id)
        .filter((bid): bid is string => typeof bid === "string" && bid.length > 0)
    )
  );

  if (bankIds.length > 0 && session.questions) {
    try {
      const { data: bankTypes } = await supabase
        .from("interview_question_bank")
        .select("id, question_type")
        .eq("user_id", user.id)
        .in("id", bankIds);

      if (Array.isArray(bankTypes)) {
        const typeById = new Map<string, string>();
        for (const row of bankTypes as Array<{ id: string; question_type?: string | null }>) {
          if (row.id && row.question_type) {
            typeById.set(row.id, row.question_type);
          }
        }
        session.questions = session.questions.map((q) => ({
          ...q,
          question_type:
            q.question_type ??
            (q.question_bank_id ? typeById.get(q.question_bank_id) ?? null : null),
        }));
      }
    } catch {
      // Non-fatal: articulation framework falls back to skill/question text heuristics cleanly.
    }
  }

  const isCompleted = session.status === "completed";

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between pb-1">
        <Link href="/interview">
          <Button
            variant="ghost"
            size="sm"
            className="text-xs text-neutral-400 hover:text-neutral-100 hover:bg-neutral-900 flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Practice Setup
          </Button>
        </Link>
      </div>

      {isCompleted ? (
        <InterviewResultsView session={session} />
      ) : (
        <InterviewWorkspace session={session} />
      )}
    </div>
  );
}
