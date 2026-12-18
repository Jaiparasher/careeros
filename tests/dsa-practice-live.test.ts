import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  executeAndGradeDsaCode,
  fetchQuestionSubmissions,
} from "@/features/dsa/submission-service";
import { fetchQuestionCodeDrafts } from "@/features/dsa/drafts-service";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

const hasLiveConfig = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    process.env.DSA_RUNNER_WORKER_URL &&
    process.env.DSA_RUNNER_SECRET
);

const JAVA_TWO_SUM_VALID = `import java.util.*;
class Solution {
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> map = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int rem = target - nums[i];
            if (map.containsKey(rem)) {
                return new int[]{map.get(rem), i};
            }
            map.put(nums[i], i);
        }
        return new int[]{};
    }
}`;

const JAVA_TWO_SUM_WRONG = `class Solution {
    public int[] twoSum(int[] nums, int target) {
        return new int[]{0, 0};
    }
}`;

describe.runIf(hasLiveConfig)(
  "DSA Practice Live Integration (Docker Java Runner + Supabase Persistence & RLS)",
  () => {
    let clientA: SupabaseClient;
    let clientB: SupabaseClient;
    let userAId = "";
    let questionId = "";

    beforeAll(async () => {
      const raw = createClient(supabaseUrl, supabaseAnonKey);
      const { data: a, error: errA } = await raw.auth.signInWithPassword({
        email: "test@gmail.com",
        password: "Test123",
      });
      if (errA || !a.user || !a.session) {
        throw new Error(`User A auth failed: ${errA?.message}`);
      }
      userAId = a.user.id;
      clientA = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${a.session.access_token}` } },
      });

      const { data: b, error: errB } = await raw.auth.signInWithPassword({
        email: "test_audit_user_b@careeros-audit.com",
        password: "AuditPass123!",
      });
      if (errB || !b.user || !b.session) {
        throw new Error(`User B auth failed: ${errB?.message}`);
      }
      clientB = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${b.session.access_token}` } },
      });

      const { data: q, error: qErr } = await clientA
        .from("dsa_questions")
        .insert({
          user_id: userAId,
          title: `[QA Synthetic] Two Sum ${Date.now()}`,
          external_problem_slug: "two-sum",
          difficulty: "easy",
          patterns: ["Arrays", "Hash Map"],
          source: "QA",
          status: "not_started",
        })
        .select("id")
        .single();

      if (qErr || !q) {
        throw new Error(`Synthetic question insert failed: ${qErr?.message}`);
      }
      questionId = q.id;
    });

    afterAll(async () => {
      if (!questionId || !clientA) return;
      await clientA.from("dsa_submissions").delete().eq("question_id", questionId);
      await clientA.from("dsa_code_drafts").delete().eq("question_id", questionId);
      await clientA.from("revision_schedules").delete().eq("question_id", questionId);
      await clientA.from("dsa_attempts").delete().eq("question_id", questionId);
      await clientA.from("dsa_questions").delete().eq("id", questionId);
    });

    it("executes Java sample tests via Docker runner and persists submission history", async () => {
      const res = await executeAndGradeDsaCode({
        supabase: clientA,
        userId: userAId,
        questionId,
        language: "Java",
        userCode: JAVA_TWO_SUM_VALID,
        mode: "run",
      });

      expect(res.success).toBe(true);
      if (!res.success) return;
      expect(res.data.verdict).toBe("accepted");
      expect(res.data.passedCount).toBe(2);
      expect(res.data.totalCount).toBe(2);
      expect(res.data.caseResults).toHaveLength(2);
      expect(res.data.submissionId).toBeTruthy();
    }, 30000);

    it("executes custom stdin in Java without marking sample verdicts failed", async () => {
      const res = await executeAndGradeDsaCode({
        supabase: clientA,
        userId: userAId,
        questionId,
        language: "Java",
        userCode: JAVA_TWO_SUM_VALID,
        mode: "run",
        customInput: "10 20 30\n50",
      });

      expect(res.success).toBe(true);
      if (!res.success) return;
      expect(res.data.verdict).toBe("accepted");
      expect(res.data.customStdout?.trim()).toBe("[1,2]");
    }, 30000);

    it("grades Submit against sample + hidden tests, redacts hidden cases, and advances revision intervals [1 -> 3]", async () => {
      const submit1 = await executeAndGradeDsaCode({
        supabase: clientA,
        userId: userAId,
        questionId,
        language: "Java",
        userCode: JAVA_TWO_SUM_VALID,
        mode: "submit",
      });

      expect(submit1.success).toBe(true);
      if (!submit1.success) return;
      expect(submit1.data.verdict).toBe("accepted");
      expect(submit1.data.passedCount).toBe(5);
      expect(submit1.data.totalCount).toBe(5);
      expect(submit1.data.caseResults).toEqual([]);
      expect(submit1.data.revisionScheduledFor).toBeTruthy();

      const { data: qAfter } = await clientA
        .from("dsa_questions")
        .select("status, last_submitted_at")
        .eq("id", questionId)
        .single();
      expect(qAfter?.status).toBe("solved");
      expect(qAfter?.last_submitted_at).toBeTruthy();

      const { data: rev1 } = await clientA
        .from("revision_schedules")
        .select("interval_days, status")
        .eq("question_id", questionId)
        .eq("status", "pending")
        .single();
      expect(rev1?.interval_days).toBe(1);

      const submit2 = await executeAndGradeDsaCode({
        supabase: clientA,
        userId: userAId,
        questionId,
        language: "Java",
        userCode: JAVA_TWO_SUM_VALID,
        mode: "submit",
      });
      expect(submit2.success).toBe(true);

      const { data: rev2 } = await clientA
        .from("revision_schedules")
        .select("interval_days, status")
        .eq("question_id", questionId)
        .eq("status", "pending")
        .single();
      expect(rev2?.interval_days).toBe(3);
    }, 45000);

    it("persists wrong_answer, bookmarks, code drafts, and enforces User B RLS isolation", async () => {
      const wrongRes = await executeAndGradeDsaCode({
        supabase: clientA,
        userId: userAId,
        questionId,
        language: "Java",
        userCode: JAVA_TWO_SUM_WRONG,
        mode: "submit",
      });
      expect(wrongRes.success).toBe(true);
      if (wrongRes.success) {
        expect(wrongRes.data.verdict).toBe("wrong_answer");
        expect(wrongRes.data.passedCount).toBe(0);
        expect(wrongRes.data.caseResults).toEqual([]);
      }

      const hist = await fetchQuestionSubmissions(clientA, userAId, questionId);
      expect(hist.schemaReady).toBe(true);
      expect(hist.submissions.length).toBeGreaterThanOrEqual(4);

      const { error: bmErr } = await clientA
        .from("dsa_questions")
        .update({ is_bookmarked: true })
        .eq("id", questionId);
      expect(bmErr).toBeNull();

      const { error: draftErr } = await clientA.from("dsa_code_drafts").upsert(
        {
          user_id: userAId,
          question_id: questionId,
          language: "Java",
          code: "// QA saved draft",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,question_id,language" }
      );
      expect(draftErr).toBeNull();

      const loadedDrafts = await fetchQuestionCodeDrafts(clientA, userAId, questionId);
      expect(loadedDrafts.schemaReady).toBe(true);
      expect(loadedDrafts.drafts.Java).toBe("// QA saved draft");

      const { data: subB } = await clientB
        .from("dsa_submissions")
        .select("id")
        .eq("question_id", questionId);
      expect(subB).toEqual([]);

      const { data: draftB, error: draftErrB } = await clientB
        .from("dsa_code_drafts")
        .select("question_id, language")
        .eq("question_id", questionId);
      expect(draftErrB).toBeNull();
      expect(draftB).toEqual([]);

      const { error: spoofErr } = await clientB.from("dsa_submissions").insert({
        user_id: userAId,
        question_id: questionId,
        language: "Java",
        source_code: "// spoof",
        submission_type: "run",
        verdict: "accepted",
        passed_count: 1,
        total_count: 1,
      });
      expect(spoofErr).toBeTruthy();
    }, 30000);
  }
);
