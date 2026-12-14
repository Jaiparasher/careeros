import type { SupabaseClient } from '@supabase/supabase-js'

// ─── Row types (mirror DB columns exactly) ─────────────────────────────────

export interface DSAQuestionRow {
  id: string
  user_id: string
  title: string
  normalized_url: string | null
  url: string | null
  difficulty: 'easy' | 'medium' | 'hard'
  patterns: string[]
  source: string | null
  status: 'not_started' | 'attempted' | 'solved' | 'needs_revision' | 'archived'
  notes: string | null
  optimal_time_complexity: string | null
  optimal_space_complexity: string | null
  archived_at: string | null
  collection_tags: string[]
  collection_order: number | null
  external_problem_slug: string | null
  source_snapshot_date: string | null
  spec_id?: string | null
  is_bookmarked?: boolean
  last_submitted_at?: string | null
  created_at: string
  updated_at: string
}

export interface DSAAttemptRow {
  id: string
  user_id: string
  question_id: string
  attempted_at: string
  outcome: 'solved_independently' | 'solved_with_hint' | 'unable_to_solve' | 'revisited'
  duration_minutes: number | null
  hint_used: boolean
  approach_notes: string | null
  mistake_notes: string | null
  time_complexity: string | null
  space_complexity: string | null
  code_language: string
  created_at: string
}

export interface RevisionScheduleRow {
  id: string
  user_id: string
  question_id: string
  scheduled_for: string
  interval_days: number
  status: 'pending' | 'completed' | 'rescheduled' | 'skipped'
  completed_at: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface DSAStats {
  total: number
  not_started: number
  attempted: number
  solved: number
  needs_revision: number
  grind75_linked: number
  grind75_solved: number
  overdue_revisions: number
}

export interface GetQuestionsOptions {
  status?: string
  difficulty?: string
  pattern?: string
  collection?: 'grind75' | 'java-backend'
  bookmarkedOnly?: boolean
  search?: string
  page?: number
  pageSize?: number
}

// ─── Service functions ──────────────────────────────────────────────────────

export async function getQuestions(
  supabase: SupabaseClient,
  userId: string,
  opts?: GetQuestionsOptions
): Promise<{ data: DSAQuestionRow[]; count: number }> {
  const rawPage = opts?.page ?? 1
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1
  const rawPageSize = opts?.pageSize ?? 50
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(100, Math.floor(rawPageSize))
      : 50
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  let query = supabase
    .from('dsa_questions')
    .select('*', { count: 'exact' })
    .eq('user_id', userId)
    .is('archived_at', null)
    .order('collection_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .range(from, to)

  if (opts?.status) {
    query = query.eq('status', opts.status)
  }
  if (opts?.difficulty) {
    query = query.eq('difficulty', opts.difficulty)
  }
  if (opts?.pattern) {
    query = query.contains('patterns', [opts.pattern])
  }
  if (opts?.collection === 'grind75') {
    query = query.contains('collection_tags', ['grind75'])
  } else if (opts?.collection === 'java-backend') {
    query = query.contains('collection_tags', ['java-backend'])
  }
  if (opts?.bookmarkedOnly) {
    query = query.eq('is_bookmarked', true)
  }
  if (opts?.search) {
    query = query.ilike('title', `%${opts.search}%`)
  }

  const { data, error, count } = await query

  if (error) {
    throw new Error(`getQuestions: ${error.message}`)
  }

  return { data: (data ?? []) as DSAQuestionRow[], count: count ?? 0 }
}

export async function getQuestion(
  supabase: SupabaseClient,
  userId: string,
  id: string
): Promise<{ question: DSAQuestionRow | null; attempts: DSAAttemptRow[]; revisions: RevisionScheduleRow[] }> {
  const [questionRes, attemptsRes, revisionsRes] = await Promise.all([
    supabase
      .from('dsa_questions')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('dsa_attempts')
      .select('*')
      .eq('question_id', id)
      .eq('user_id', userId)
      .order('attempted_at', { ascending: false }),
    supabase
      .from('revision_schedules')
      .select('*')
      .eq('question_id', id)
      .eq('user_id', userId)
      .order('scheduled_for', { ascending: true }),
  ])

  if (questionRes.error) {
    throw new Error(`getQuestion: ${questionRes.error.message}`)
  }

  if (!questionRes.data) {
    return { question: null, attempts: [], revisions: [] }
  }

  if (attemptsRes.error) {
    throw new Error(`getQuestion attempts: ${attemptsRes.error.message}`)
  }

  if (revisionsRes.error) {
    throw new Error(`getQuestion revisions: ${revisionsRes.error.message}`)
  }

  return {
    question: questionRes.data as DSAQuestionRow,
    attempts: (attemptsRes.data ?? []) as DSAAttemptRow[],
    revisions: (revisionsRes.data ?? []) as RevisionScheduleRow[],
  }
}

export async function getDueRevisions(
  supabase: SupabaseClient,
  userId: string,
  asOfDate: string
): Promise<(RevisionScheduleRow & { question: DSAQuestionRow })[]> {
  const { data: revisions, error: revErr } = await supabase
    .from('revision_schedules')
    .select(
      '*, question:dsa_questions(id, user_id, title, normalized_url, url, difficulty, patterns, source, status, notes, optimal_time_complexity, optimal_space_complexity, archived_at, collection_tags, collection_order, external_problem_slug, source_snapshot_date, created_at, updated_at)'
    )
    .eq('user_id', userId)
    .eq('status', 'pending')
    .lte('scheduled_for', asOfDate)
    .order('scheduled_for', { ascending: true })

  if (revErr) {
    throw new Error(`getDueRevisions: ${revErr.message}`)
  }

  if (!revisions || revisions.length === 0) {
    return []
  }

  type RevisionWithOptionalQuestion = RevisionScheduleRow & {
    question?: DSAQuestionRow | DSAQuestionRow[] | null
  }

  const rows = revisions as RevisionWithOptionalQuestion[]

  // Embedded foreign-key join returns `.question` in 1 round-trip on PostgREST;
  // fallback only triggers if a caller/test returns unembedded rows (`question === undefined`).
  const missingQuestionIds = Array.from(
    new Set(rows.filter((r) => r.question === undefined).map((r) => r.question_id))
  )

  const qMap = new Map<string, DSAQuestionRow>()
  if (missingQuestionIds.length > 0) {
    const { data: questions, error: qErr } = await supabase
      .from('dsa_questions')
      .select(
        'id, user_id, title, normalized_url, url, difficulty, patterns, source, status, notes, optimal_time_complexity, optimal_space_complexity, archived_at, collection_tags, collection_order, external_problem_slug, source_snapshot_date, created_at, updated_at'
      )
      .eq('user_id', userId)
      .in('id', missingQuestionIds)

    if (qErr) {
      throw new Error(`getDueRevisions questions: ${qErr.message}`)
    }

    for (const q of questions ?? []) {
      qMap.set(q.id, q as DSAQuestionRow)
    }
  }

  const results: (RevisionScheduleRow & { question: DSAQuestionRow })[] = []

  for (const r of rows) {
    const { question: rawEmbedded, ...revisionFields } = r
    const embedded = Array.isArray(rawEmbedded) ? rawEmbedded[0] : rawEmbedded
    const matched = embedded !== undefined ? embedded : (qMap.get(r.question_id) ?? null)

    if (matched && (matched.archived_at !== null || matched.status === 'archived')) {
      continue
    }

    results.push({
      ...(revisionFields as RevisionScheduleRow),
      question: matched ?? {
        id: r.question_id,
        user_id: userId,
        title: 'Unknown Question',
        normalized_url: null,
        url: null,
        difficulty: 'medium',
        patterns: [],
        source: null,
        status: 'needs_revision',
        notes: null,
        optimal_time_complexity: null,
        optimal_space_complexity: null,
        archived_at: null,
        collection_tags: [],
        collection_order: null,
        external_problem_slug: null,
        source_snapshot_date: null,
        created_at: r.created_at,
        updated_at: r.updated_at,
      },
    })
  }

  return results
}

export async function getDSAStats(
  supabase: SupabaseClient,
  userId: string
): Promise<DSAStats> {
  const today = new Date().toISOString().slice(0, 10)

  // Execute independent questions and overdue-revision queries concurrently
  const [questionsRes, revisionsRes] = await Promise.all([
    supabase
      .from('dsa_questions')
      .select('status, collection_tags')
      .eq('user_id', userId)
      .is('archived_at', null),
    supabase
      .from('revision_schedules')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'pending')
      .lt('scheduled_for', today),
  ])

  if (questionsRes.error) {
    throw new Error(`getDSAStats questions: ${questionsRes.error.message}`)
  }

  if (revisionsRes.error) {
    throw new Error(`getDSAStats revisions: ${revisionsRes.error.message}`)
  }

  const rows = (questionsRes.data ?? []) as Pick<
    DSAQuestionRow,
    'status' | 'collection_tags'
  >[]
  const overdue_revisions = revisionsRes.count

  const total = rows.length
  const not_started = rows.filter((r) => r.status === 'not_started').length
  const attempted = rows.filter((r) => r.status === 'attempted').length
  const solved = rows.filter((r) => r.status === 'solved').length
  const needs_revision = rows.filter((r) => r.status === 'needs_revision').length

  const grind75Rows = rows.filter((r) => r.collection_tags?.includes('grind75'))
  const grind75_linked = grind75Rows.length
  const grind75_solved = grind75Rows.filter((r) => r.status === 'solved').length

  return {
    total,
    not_started,
    attempted,
    solved,
    needs_revision,
    grind75_linked,
    grind75_solved,
    overdue_revisions: overdue_revisions ?? 0,
  }
}
