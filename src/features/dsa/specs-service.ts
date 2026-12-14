import type { SupabaseClient } from '@supabase/supabase-js'
import {
  listJavaBackendSpecs,
  resolveBuiltInPublicSpec,
} from './specs-catalog'
import type {
  DSAProblemSpec,
  ProblemEditorial,
  ProblemExample,
  ProblemHint,
  ProblemTestCase,
  SupportedCodeLanguage,
} from './specs-types'
import type { DSAQuestionRow } from './service'

interface DbSpecRow {
  id: string
  slug: string
  title: string
  difficulty: 'easy' | 'medium' | 'hard'
  patterns: string[]
  is_system: boolean
  statement_md: string
  constraints_md: string | null
  examples_json: unknown
  hints_json: unknown
  editorial_md: string | null
  optimal_time_complexity: string | null
  optimal_space_complexity: string | null
  starter_code_json: unknown
  driver_code_json: unknown
  time_limit_ms: number
  memory_limit_kb: number
}

interface DbSampleTestRow {
  order_index: number
  input_text: string
  expected_output: string
  explanation: string | null
}

function parseEditorialFromRow(row: DbSpecRow): ProblemEditorial {
  const builtIn = resolveBuiltInPublicSpec({ external_problem_slug: row.slug, title: row.title })
  if (builtIn) {
    return builtIn.editorial
  }

  return {
    approachTitle: 'Solution Approach',
    summary: row.editorial_md ?? 'No editorial summary provided.',
    walkthroughSteps: row.editorial_md ? row.editorial_md.split('\n').filter(Boolean) : [],
    timeComplexity: row.optimal_time_complexity ?? 'Not specified',
    spaceComplexity: row.optimal_space_complexity ?? 'Not specified',
    commonMistakes: [],
  }
}

function mapDbSpecToPublic(row: DbSpecRow, sampleRows: DbSampleTestRow[]): DSAProblemSpec {
  const builtIn = resolveBuiltInPublicSpec({ external_problem_slug: row.slug, title: row.title })
  const constraints = row.constraints_md
    ? row.constraints_md.split('\n').map((c) => c.trim()).filter(Boolean)
    : (builtIn?.constraints ?? [])

  const examples = Array.isArray(row.examples_json)
    ? (row.examples_json as ProblemExample[])
    : (builtIn?.examples ?? [])

  const hints = Array.isArray(row.hints_json)
    ? (row.hints_json as ProblemHint[])
    : (builtIn?.hints ?? [])

  const starterObj =
    row.starter_code_json && typeof row.starter_code_json === 'object'
      ? (row.starter_code_json as Partial<Record<SupportedCodeLanguage, string>>)
      : {}

  const driverObj =
    row.driver_code_json && typeof row.driver_code_json === 'object'
      ? (row.driver_code_json as Partial<Record<SupportedCodeLanguage, string>>)
      : {}

  const sampleTests: ProblemTestCase[] =
    sampleRows.length > 0
      ? sampleRows.map((t) => ({
          orderIndex: t.order_index,
          inputText: t.input_text,
          expectedOutput: t.expected_output,
          explanation: t.explanation ?? undefined,
        }))
      : (builtIn?.sampleTests ?? [])

  return {
    slug: row.slug,
    title: row.title,
    difficulty: row.difficulty,
    patterns: row.patterns ?? [],
    collection: builtIn?.collection ?? 'core-dsa',
    estimatedMinutes: builtIn?.estimatedMinutes ?? 25,
    isSystem: row.is_system,
    statementMd: row.statement_md,
    constraints,
    examples,
    hints,
    editorial: parseEditorialFromRow(row),
    optimalTimeComplexity: row.optimal_time_complexity ?? builtIn?.optimalTimeComplexity ?? 'O(n)',
    optimalSpaceComplexity: row.optimal_space_complexity ?? builtIn?.optimalSpaceComplexity ?? 'O(1)',
    starterCode: {
      Java: starterObj.Java ?? builtIn?.starterCode.Java ?? '',
      'C++': starterObj['C++'] ?? builtIn?.starterCode['C++'] ?? '',
      Python: starterObj.Python ?? builtIn?.starterCode.Python ?? '',
      JavaScript: starterObj.JavaScript ?? builtIn?.starterCode.JavaScript ?? '',
    },
    driverCode: {
      Java: driverObj.Java ?? builtIn?.driverCode.Java ?? '',
      'C++': driverObj['C++'] ?? builtIn?.driverCode['C++'] ?? '',
      Python: driverObj.Python ?? builtIn?.driverCode.Python ?? '',
      JavaScript: driverObj.JavaScript ?? builtIn?.driverCode.JavaScript ?? '',
    },
    sampleTests,
    timeLimitMs: row.time_limit_ms,
    memoryLimitKb: row.memory_limit_kb,
  }
}

/**
 * Resolves the public Problem Specification (statement, constraints, hints, editorial,
 * sample tests, and language templates — never hidden tests) for a question.
 * Gracefully degrades to the versioned built-in catalog when DB migration 0019 is absent
 * or `spec_id` is unset.
 */
export async function resolveQuestionPublicSpec(
  supabase: SupabaseClient,
  question: Pick<DSAQuestionRow, 'spec_id' | 'external_problem_slug' | 'url' | 'title'>
): Promise<DSAProblemSpec | null> {
  if (question.spec_id && typeof supabase?.from === 'function') {
    try {
      const [specRes, sampleRes] = await Promise.all([
        supabase
          .from('dsa_problem_specs')
          .select(
            'id, slug, title, difficulty, patterns, is_system, statement_md, constraints_md, examples_json, hints_json, editorial_md, optimal_time_complexity, optimal_space_complexity, starter_code_json, driver_code_json, time_limit_ms, memory_limit_kb'
          )
          .eq('id', question.spec_id)
          .maybeSingle(),
        supabase
          .from('dsa_problem_sample_tests')
          .select('order_index, input_text, expected_output, explanation')
          .eq('spec_id', question.spec_id)
          .order('order_index', { ascending: true }),
      ])

      if (!specRes.error && specRes.data) {
        const samples = !sampleRes.error && Array.isArray(sampleRes.data)
          ? (sampleRes.data as DbSampleTestRow[])
          : []
        return mapDbSpecToPublic(specRes.data as DbSpecRow, samples)
      }
    } catch {
      // Fall back cleanly to built-in catalog on pre-0019 schema or unit mocks
    }
  }

  return resolveBuiltInPublicSpec({
    external_problem_slug: question.external_problem_slug,
    url: question.url,
    title: question.title,
  })
}

export interface JavaBackendSeedResult {
  inserted: number
  skipped: number
  errors: string[]
}

/**
 * Idempotently provisions CareerOS's original Java Backend practical coding drills
 * into `dsa_questions` tagged with `collection_tags: ['java-backend']` without touching
 * Grind 75 collection_order or user progress.
 */
export async function seedJavaBackendProblems(
  supabase: SupabaseClient,
  userId: string
): Promise<JavaBackendSeedResult> {
  const result: JavaBackendSeedResult = { inserted: 0, skipped: 0, errors: [] }
  const specs = listJavaBackendSpecs()

  const { data: existingRows, error: fetchErr } = await supabase
    .from('dsa_questions')
    .select('id, external_problem_slug, status, collection_tags')
    .eq('user_id', userId)
    .is('archived_at', null)

  if (fetchErr) {
    result.errors.push(`Failed to inspect existing problems: ${fetchErr.message}`)
    return result
  }

  const existingBySlug = new Map<string, { id: string; collection_tags: string[] | null }>()
  for (const row of existingRows ?? []) {
    if (row.external_problem_slug) {
      existingBySlug.set(row.external_problem_slug, {
        id: row.id,
        collection_tags: (row.collection_tags as string[] | null) ?? null,
      })
    }
  }

  for (const spec of specs) {
    const existing = existingBySlug.get(spec.slug)
    if (existing) {
      const tags = existing.collection_tags ?? []
      if (tags.includes('java-backend')) {
        result.skipped++
        continue
      }
      const { error: tagErr } = await supabase
        .from('dsa_questions')
        .update({ collection_tags: [...tags, 'java-backend'] })
        .eq('id', existing.id)
        .eq('user_id', userId)
      if (tagErr) {
        result.errors.push(`Failed to tag ${spec.slug}: ${tagErr.message}`)
      } else {
        result.skipped++
      }
      continue
    }

    const { error: insertErr } = await supabase.from('dsa_questions').insert({
      user_id: userId,
      title: spec.title,
      difficulty: spec.difficulty,
      patterns: spec.patterns,
      source: 'CareerOS Java Backend',
      status: 'not_started',
      optimal_time_complexity: spec.optimalTimeComplexity,
      optimal_space_complexity: spec.optimalSpaceComplexity,
      collection_tags: ['java-backend'],
      external_problem_slug: spec.slug,
    })

    if (insertErr) {
      result.errors.push(`Failed to insert ${spec.title}: ${insertErr.message}`)
    } else {
      result.inserted++
    }
  }

  return result
}
