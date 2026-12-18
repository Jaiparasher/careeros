import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { InMemoryRateLimiter } from '@/features/ai/rate-limiter'
import { resolveBuiltInInternalSpec } from './specs-catalog'
import { buildExecutionSource } from './harness-builder'
import {
  defaultDsaRunner,
  type DsaRunnerAdapter,
  type ExecuteCodeResult,
  type ExecutionVerdict,
} from './runner-adapter'
import { getNextRevisionDate, getNextRevisionIntervalDays, getRevisionStatus } from './revision'
import type { InternalDSAProblemSpec, SupportedCodeLanguage } from './specs-types'
import type { DSAQuestionRow } from './service'

export interface DsaSubmissionRow {
  id: string
  user_id: string
  question_id: string
  attempt_id: string | null
  language: SupportedCodeLanguage
  source_code: string
  submission_type: 'run' | 'submit'
  verdict: ExecutionVerdict
  passed_count: number
  total_count: number
  runtime_ms: number | null
  memory_kb: number | null
  stderr_excerpt: string | null
  failed_case_index: number | null
  created_at: string
}

export interface ExecuteSubmissionResponse {
  verdict: ExecutionVerdict
  mode: 'run' | 'submit'
  passedCount: number
  totalCount: number
  runtimeMs: number | null
  stderrExcerpt: string | null
  failedCaseIndex: number | null
  caseResults: ExecuteCodeResult['results']
  customStdout?: string
  submissionId?: string | null
  revisionScheduledFor?: string | null
  persistenceWarning?: string
}

// Per-instance rate limit for sandbox execution (20 requests per 60s per user)
export const dsaExecutionRateLimiter = new InMemoryRateLimiter({
  defaultLimit: 20,
  defaultWindowMs: 60_000,
})

function isMissingSubmissionTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  const msg = err.message ?? ''
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    msg.includes('dsa_submissions') ||
    msg.includes('dsa_problem_hidden_tests') ||
    msg.includes('schema cache')
  )
}

export async function fetchQuestionSubmissions(
  supabase: SupabaseClient,
  userId: string,
  questionId: string
): Promise<{ submissions: DsaSubmissionRow[]; schemaReady: boolean }> {
  if (typeof supabase?.from !== 'function') {
    return { submissions: [], schemaReady: false }
  }

  try {
    const { data, error } = await supabase
      .from('dsa_submissions')
      .select(
        'id, user_id, question_id, attempt_id, language, source_code, submission_type, verdict, passed_count, total_count, runtime_ms, memory_kb, stderr_excerpt, failed_case_index, created_at'
      )
      .eq('user_id', userId)
      .eq('question_id', questionId)
      .order('created_at', { ascending: false })
      .limit(20)

    if (error) {
      if (isMissingSubmissionTableError(error)) {
        return { submissions: [], schemaReady: false }
      }
      throw new Error(`fetchQuestionSubmissions: ${error.message}`)
    }

    return {
      submissions: (data ?? []) as DsaSubmissionRow[],
      schemaReady: true,
    }
  } catch {
    return { submissions: [], schemaReady: false }
  }
}

async function resolveServerGradingSpec(
  supabase: SupabaseClient,
  question: Pick<DSAQuestionRow, 'spec_id' | 'external_problem_slug' | 'url' | 'title'>
): Promise<InternalDSAProblemSpec | null> {
  // Server-side catalog resolves canonical built-in specs + hidden tests cleanly
  const builtIn = resolveBuiltInInternalSpec({
    external_problem_slug: question.external_problem_slug,
    url: question.url,
    title: question.title,
  })
  if (builtIn) return builtIn

  // Future custom user-authored DB specs (`is_system = false` owned by current user)
  if (question.spec_id && typeof supabase?.from === 'function') {
    try {
      const [specRes, sampleRes, hiddenRes] = await Promise.all([
        supabase
          .from('dsa_problem_specs')
          .select('*')
          .eq('id', question.spec_id)
          .maybeSingle(),
        supabase
          .from('dsa_problem_sample_tests')
          .select('order_index, input_text, expected_output, explanation')
          .eq('spec_id', question.spec_id)
          .order('order_index', { ascending: true }),
        supabase
          .from('dsa_problem_hidden_tests')
          .select('order_index, input_text, expected_output')
          .eq('spec_id', question.spec_id)
          .order('order_index', { ascending: true }),
      ])

      if (!specRes.error && specRes.data) {
        const s = specRes.data as Record<string, unknown>
        const starterObj = (s.starter_code_json ?? {}) as Record<SupportedCodeLanguage, string>
        const driverObj = (s.driver_code_json ?? {}) as Record<SupportedCodeLanguage, string>
        return {
          slug: String(s.slug),
          title: String(s.title),
          difficulty: s.difficulty as 'easy' | 'medium' | 'hard',
          patterns: (s.patterns as string[]) ?? [],
          collection: 'core-dsa',
          estimatedMinutes: 25,
          isSystem: Boolean(s.is_system),
          statementMd: String(s.statement_md),
          constraints: [],
          examples: [],
          hints: [],
          editorial: {
            approachTitle: 'Solution',
            summary: String(s.editorial_md ?? ''),
            walkthroughSteps: [],
            timeComplexity: String(s.optimal_time_complexity ?? ''),
            spaceComplexity: String(s.optimal_space_complexity ?? ''),
            commonMistakes: [],
          },
          optimalTimeComplexity: String(s.optimal_time_complexity ?? ''),
          optimalSpaceComplexity: String(s.optimal_space_complexity ?? ''),
          starterCode: starterObj,
          driverCode: driverObj,
          sampleTests: ((sampleRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
            orderIndex: Number(r.order_index),
            inputText: String(r.input_text),
            expectedOutput: String(r.expected_output),
            explanation: r.explanation ? String(r.explanation) : undefined,
          })),
          hiddenTests: ((hiddenRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
            orderIndex: Number(r.order_index),
            inputText: String(r.input_text),
            expectedOutput: String(r.expected_output),
          })),
          timeLimitMs: Number(s.time_limit_ms ?? 2000),
          memoryLimitKb: Number(s.memory_limit_kb ?? 262144),
        }
      }
    } catch {
      return null
    }
  }

  return null
}

export async function executeAndGradeDsaCode(params: {
  supabase: SupabaseClient
  userId: string
  questionId: string
  language: SupportedCodeLanguage
  userCode: string
  mode: 'run' | 'submit'
  customInput?: string
  hintUsed?: boolean
  runner?: DsaRunnerAdapter
  rateLimiter?: InMemoryRateLimiter
}): Promise<{ success: true; data: ExecuteSubmissionResponse } | { success: false; error: string }> {
  const {
    supabase,
    userId,
    questionId,
    language,
    userCode,
    mode,
    customInput,
    hintUsed = false,
    runner = defaultDsaRunner,
    rateLimiter = dsaExecutionRateLimiter,
  } = params

  // 1. Rate-limit sandbox execution requests
  const rate = rateLimiter.check(userId)
  if (!rate.allowed) {
    return {
      success: false,
      error: `Execution rate limit reached. Retry in ${rate.retryAfterSeconds}s.`,
    }
  }

  // 2. Verify runner configuration BEFORE heavy grading or DB writes (fail-closed)
  const preflight = runner.preflight()
  if (!preflight.configured) {
    return {
      success: false,
      error:
        preflight.error ??
        'Isolated code execution worker is not configured.',
    }
  }

  // 3. Verify ownership & load question metadata
  const { data: question, error: qErr } = await supabase
    .from('dsa_questions')
    .select('id, user_id, title, url, external_problem_slug, spec_id, status')
    .eq('id', questionId)
    .eq('user_id', userId)
    .maybeSingle()

  if (qErr) return { success: false, error: qErr.message }
  if (!question) return { success: false, error: 'Question not found.' }

  // 4. Resolve spec + build test harness
  const spec = await resolveServerGradingSpec(
    supabase,
    question as Pick<DSAQuestionRow, 'spec_id' | 'external_problem_slug' | 'url' | 'title'>
  )

  const isCustomRun = mode === 'run' && typeof customInput === 'string'

  if (!spec && !isCustomRun) {
    return {
      success: false,
      error:
        'This custom/external question has no automated test suite yet. Switch to Custom Input -> Run Custom or log your attempt after solving.',
    }
  }

  const driver = spec?.driverCode?.[language] ?? ''
  const mergedSource =
    spec && driver
      ? buildExecutionSource(language, userCode, driver)
      : userCode

  const testCases = isCustomRun
    ? [{ orderIndex: 0, inputText: customInput ?? '', expectedOutput: '' }]
    : mode === 'run'
      ? (spec?.sampleTests ?? []).map((t) => ({
          orderIndex: t.orderIndex,
          inputText: t.inputText,
          expectedOutput: t.expectedOutput,
        }))
      : [
          ...(spec?.sampleTests ?? []).map((t, idx) => ({
            orderIndex: idx,
            inputText: t.inputText,
            expectedOutput: t.expectedOutput,
          })),
          ...(spec?.hiddenTests ?? []).map((t, idx) => ({
            orderIndex: (spec?.sampleTests.length ?? 0) + idx,
            inputText: t.inputText,
            expectedOutput: t.expectedOutput,
          })),
        ]

  if (testCases.length === 0) {
    return {
      success: false,
      error: 'No test cases configured for this problem.',
    }
  }

  // 5. Execute in isolated sandbox (redact outputs on 'submit' so hidden tests never leak!)
  const execResult = await runner.execute({
    language,
    sourceCode: mergedSource,
    testCases,
    timeLimitMs: spec?.timeLimitMs ?? 2000,
    redactOutputs: mode === 'submit',
  })

  if (!execResult.success && execResult.verdict === 'internal_error') {
    return {
      success: false,
      error: execResult.stderrExcerpt ?? execResult.error ?? 'Code execution worker failed.',
    }
  }

  // Custom run returns stdout/stderr directly without judging correctness against empty expectedOutput
  if (isCustomRun) {
    const firstCase = execResult.results[0]
    const effectiveVerdict: ExecutionVerdict =
      execResult.verdict === 'wrong_answer' ? 'accepted' : execResult.verdict
    return {
      success: true,
      data: {
        verdict: effectiveVerdict,
        mode: 'run',
        passedCount: effectiveVerdict === 'accepted' ? 1 : 0,
        totalCount: 1,
        runtimeMs: execResult.runtimeMs,
        stderrExcerpt:
          effectiveVerdict === 'compile_error' ||
          effectiveVerdict === 'runtime_error' ||
          effectiveVerdict === 'time_limit_exceeded'
            ? execResult.stderrExcerpt
            : firstCase?.stderr || null,
        failedCaseIndex: null,
        caseResults: [],
        customStdout: firstCase?.actualOutput ?? '',
      },
    }
  }

  // 6. Save draft + submission record & update spaced repetition on Submit
  let submissionId: string | null = null
  let revisionScheduledFor: string | null = null
  let persistenceWarning: string | undefined

  let linkedAttemptId: string | null = null
  let nextRevisionPlan: { interval: number; scheduledFor: string; notes: string } | null = null

  if (mode === 'submit' && execResult.verdict === 'accepted') {
    const outcome = hintUsed ? 'solved_with_hint' : 'solved_independently'
    const nowIso = new Date().toISOString()
    const newStatus = getRevisionStatus(outcome)

    // Wave 1: insert attempt, update question status, and inspect pending revision concurrently
    const [attemptRes, , existingRevRes] = await Promise.all([
      supabase
        .from('dsa_attempts')
        .insert({
          user_id: userId,
          question_id: questionId,
          attempted_at: nowIso,
          outcome,
          hint_used: hintUsed,
          code_language: language,
          time_complexity: spec?.optimalTimeComplexity ?? null,
          space_complexity: spec?.optimalSpaceComplexity ?? null,
          approach_notes: `Passed all ${execResult.totalCount} automated test cases (${execResult.runtimeMs ?? 0}ms) in ${language}.`,
        })
        .select('id')
        .single(),
      supabase
        .from('dsa_questions')
        .update({
          status: newStatus,
          last_submitted_at: nowIso,
        })
        .eq('id', questionId)
        .eq('user_id', userId),
      supabase
        .from('revision_schedules')
        .select('interval_days')
        .eq('question_id', questionId)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .maybeSingle(),
    ])

    if (!attemptRes.error && attemptRes.data?.id) {
      linkedAttemptId = String(attemptRes.data.id)
    }

    const currentInterval = (existingRevRes.data?.interval_days as number | undefined) ?? null
    const nextInterval = getNextRevisionIntervalDays(currentInterval, outcome)
    if (nextInterval !== null) {
      const scheduledFor = getNextRevisionDate(new Date(), nextInterval)
        .toISOString()
        .slice(0, 10)
      nextRevisionPlan = {
        interval: nextInterval,
        scheduledFor,
        notes: `Auto-scheduled after accepted ${language} submission`,
      }
      revisionScheduledFor = scheduledFor
    }
  } else if (mode === 'submit' && question.status === 'not_started') {
    // Run attempted status update concurrently with submission persistence below
    nextRevisionPlan = null
  }

  const persistRevisionUpdate = async () => {
    if (nextRevisionPlan) {
      await supabase
        .from('revision_schedules')
        .update({ status: 'rescheduled' })
        .eq('question_id', questionId)
        .eq('user_id', userId)
        .eq('status', 'pending')

      await supabase.from('revision_schedules').insert({
        user_id: userId,
        question_id: questionId,
        scheduled_for: nextRevisionPlan.scheduledFor,
        interval_days: nextRevisionPlan.interval,
        status: 'pending',
        notes: nextRevisionPlan.notes,
      })
    } else if (mode === 'submit' && execResult.verdict !== 'accepted' && question.status === 'not_started') {
      await supabase
        .from('dsa_questions')
        .update({ status: 'attempted' })
        .eq('id', questionId)
        .eq('user_id', userId)
    }
  }

  try {
    const [, subResult] = await Promise.all([
      persistRevisionUpdate(),
      supabase
        .from('dsa_submissions')
        .insert({
          user_id: userId,
          question_id: questionId,
          attempt_id: linkedAttemptId,
          language,
          source_code: userCode,
          submission_type: mode,
          verdict: execResult.verdict,
          passed_count: execResult.passedCount,
          total_count: execResult.totalCount,
          runtime_ms: execResult.runtimeMs,
          stderr_excerpt: execResult.stderrExcerpt,
          failed_case_index: execResult.failedCaseIndex,
        })
        .select('id')
        .single(),
    ])
    const { data: subRow, error: subErr } = subResult

    if (subErr) {
      if (isMissingSubmissionTableError(subErr)) {
        persistenceWarning =
          'Apply migration 0021_dsa_hidden_tests_and_submissions.sql to persist submission history.'
      } else {
        persistenceWarning = `Submission executed, but history save failed: ${subErr.message}`
      }
    } else if (subRow?.id) {
      submissionId = String(subRow.id)
    }
  } catch {
    persistenceWarning = 'Submission executed cleanly, but submission history could not be saved.'
  }

  return {
    success: true,
    data: {
      verdict: execResult.verdict,
      mode,
      passedCount: execResult.passedCount,
      totalCount: execResult.totalCount,
      runtimeMs: execResult.runtimeMs,
      stderrExcerpt: execResult.stderrExcerpt,
      failedCaseIndex: execResult.failedCaseIndex,
      // Strictly strip case-level details on 'submit' so hidden test inputs/outputs never leak
      caseResults: mode === 'submit' ? [] : execResult.results,
      submissionId,
      revisionScheduledFor,
      persistenceWarning,
    },
  }
}
