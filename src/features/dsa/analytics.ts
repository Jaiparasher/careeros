import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveBuiltInPublicSpec } from './specs-catalog'
import type { DSAAttemptRow, DSAQuestionRow } from './service'

export interface PatternProgressSummary {
  pattern: string
  total: number
  solved: number
  needsRevision: number
}

export interface DSAPracticeAnalytics {
  totalAttempts: number
  solvedIndependently: number
  solvedWithHint: number
  unableToSolve: number
  revisited: number
  independentAccuracyPercent: number | null
  currentStreakDays: number
  longestStreakDays: number
  practiceDates: string[]
  specsAvailableCount: number
  bookmarkedCount: number
  weakPatterns: PatternProgressSummary[]
}

function addDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10))
  const dt = new Date(Date.UTC(y!, m! - 1, d!))
  dt.setUTCDate(dt.getUTCDate() + deltaDays)
  return dt.toISOString().slice(0, 10)
}

/**
 * Pure deterministic calculation of streaks, attempt accuracy, spec coverage,
 * and weak patterns solely from persisted DSA records.
 */
export function computeDSAPracticeAnalytics(
  questions: Pick<DSAQuestionRow, 'status' | 'patterns' | 'is_bookmarked' | 'external_problem_slug' | 'url' | 'title'>[],
  attempts: Pick<DSAAttemptRow, 'outcome' | 'attempted_at'>[],
  todayStr: string
): DSAPracticeAnalytics {
  let solvedIndependently = 0
  let solvedWithHint = 0
  let unableToSolve = 0
  let revisited = 0
  const dateSet = new Set<string>()

  for (const a of attempts) {
    if (a.outcome === 'solved_independently') solvedIndependently++
    else if (a.outcome === 'solved_with_hint') solvedWithHint++
    else if (a.outcome === 'unable_to_solve') unableToSolve++
    else if (a.outcome === 'revisited') revisited++

    const day = typeof a.attempted_at === 'string' ? a.attempted_at.slice(0, 10) : ''
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      dateSet.add(day)
    }
  }

  const gradedTotal = solvedIndependently + solvedWithHint + unableToSolve
  const independentAccuracyPercent =
    gradedTotal > 0 ? Math.round((solvedIndependently / gradedTotal) * 100) : null

  const practiceDates = Array.from(dateSet).sort()

  // Longest consecutive-day streak across sorted YYYY-MM-DD dates
  let longestStreakDays = 0
  let run = 0
  let prevDay: string | null = null
  for (const d of practiceDates) {
    if (prevDay && addDays(prevDay, 1) === d) {
      run += 1
    } else {
      run = 1
    }
    if (run > longestStreakDays) longestStreakDays = run
    prevDay = d
  }

  // Current active streak ending today or yesterday
  let currentStreakDays = 0
  if (dateSet.has(todayStr) || dateSet.has(addDays(todayStr, -1))) {
    let cursor = dateSet.has(todayStr) ? todayStr : addDays(todayStr, -1)
    while (dateSet.has(cursor)) {
      currentStreakDays += 1
      cursor = addDays(cursor, -1)
    }
  }

  let specsAvailableCount = 0
  let bookmarkedCount = 0
  const patternMap = new Map<string, PatternProgressSummary>()

  for (const q of questions) {
    if (q.is_bookmarked) bookmarkedCount += 1
    if (resolveBuiltInPublicSpec(q)) specsAvailableCount += 1

    for (const p of q.patterns ?? []) {
      const entry = patternMap.get(p) ?? {
        pattern: p,
        total: 0,
        solved: 0,
        needsRevision: 0,
      }
      entry.total += 1
      if (q.status === 'solved') entry.solved += 1
      if (q.status === 'needs_revision') entry.needsRevision += 1
      patternMap.set(p, entry)
    }
  }

  const weakPatterns = Array.from(patternMap.values())
    .filter((p) => p.solved < p.total || p.needsRevision > 0)
    .sort((a, b) => {
      if (b.needsRevision !== a.needsRevision) return b.needsRevision - a.needsRevision
      const aUnsolved = a.total - a.solved
      const bUnsolved = b.total - b.solved
      if (bUnsolved !== aUnsolved) return bUnsolved - aUnsolved
      return a.pattern.localeCompare(b.pattern)
    })
    .slice(0, 5)

  return {
    totalAttempts: attempts.length,
    solvedIndependently,
    solvedWithHint,
    unableToSolve,
    revisited,
    independentAccuracyPercent,
    currentStreakDays,
    longestStreakDays,
    practiceDates,
    specsAvailableCount,
    bookmarkedCount,
    weakPatterns,
  }
}

export async function fetchDSAPracticeAnalytics(
  supabase: SupabaseClient,
  userId: string,
  todayStr: string
): Promise<DSAPracticeAnalytics> {
  if (typeof supabase?.from !== 'function') {
    return computeDSAPracticeAnalytics([], [], todayStr)
  }

  try {
    const [qRes, aRes] = await Promise.all([
      supabase
        .from('dsa_questions')
        .select('status, patterns, is_bookmarked, external_problem_slug, url, title')
        .eq('user_id', userId)
        .is('archived_at', null),
      supabase
        .from('dsa_attempts')
        .select('outcome, attempted_at')
        .eq('user_id', userId)
        .order('attempted_at', { ascending: false })
        .limit(1000),
    ])

    let qData: unknown[] | null = qRes.data
    // Fallback gracefully if migration 0019's `is_bookmarked` column is not yet applied
    if (qRes.error) {
      const msg = qRes.error.message ?? ''
      if (msg.includes('is_bookmarked') || qRes.error.code === '42703' || qRes.error.code === 'PGRST204') {
        const fallbackRes = await supabase
          .from('dsa_questions')
          .select('status, patterns, external_problem_slug, url, title')
          .eq('user_id', userId)
          .is('archived_at', null)
        qData = fallbackRes.data ?? []
      } else {
        throw new Error(`fetchDSAPracticeAnalytics questions: ${qRes.error.message}`)
      }
    }

    if (aRes.error) {
      throw new Error(`fetchDSAPracticeAnalytics attempts: ${aRes.error.message}`)
    }

    return computeDSAPracticeAnalytics(
      (qData ?? []) as Pick<
        DSAQuestionRow,
        'status' | 'patterns' | 'is_bookmarked' | 'external_problem_slug' | 'url' | 'title'
      >[],
      (aRes.data ?? []) as Pick<DSAAttemptRow, 'outcome' | 'attempted_at'>[],
      todayStr
    )
  } catch {
    return computeDSAPracticeAnalytics([], [], todayStr)
  }
}
