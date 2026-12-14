import { CORE_DSA_SPECS_PART_1 } from './specs-catalog-core'
import { CORE_AND_BACKEND_DSA_SPECS_PART_2 } from './specs-catalog-backend'
import {
  toPublicProblemSpec,
  type DSAProblemSpec,
  type InternalDSAProblemSpec,
} from './specs-types'
import { extractProblemSlug } from './normalize'

export const DSA_PROBLEM_SPECS_CATALOG: readonly InternalDSAProblemSpec[] = [
  ...CORE_DSA_SPECS_PART_1,
  ...CORE_AND_BACKEND_DSA_SPECS_PART_2,
]

const SPEC_BY_SLUG = new Map<string, InternalDSAProblemSpec>(
  DSA_PROBLEM_SPECS_CATALOG.map((spec) => [spec.slug, spec])
)

function slugifyTitle(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Looks up a built-in spec with hidden test cases (server-only grading path).
 */
export function getInternalSpecBySlug(slug: string | null | undefined): InternalDSAProblemSpec | null {
  if (!slug) return null
  return SPEC_BY_SLUG.get(slug.trim().toLowerCase()) ?? null
}

/**
 * Resolves a public spec projection (hidden tests stripped) from either
 * `external_problem_slug`, canonical LeetCode URL, or exact title slug.
 */
export function resolveBuiltInPublicSpec(input: {
  external_problem_slug?: string | null
  url?: string | null
  title?: string | null
}): DSAProblemSpec | null {
  const candidates: string[] = []

  if (input.external_problem_slug) {
    candidates.push(input.external_problem_slug.trim().toLowerCase())
  }
  if (input.url) {
    const urlSlug = extractProblemSlug(input.url)
    if (urlSlug) candidates.push(urlSlug.toLowerCase())
  }
  if (input.title) {
    candidates.push(slugifyTitle(input.title))
  }

  for (const candidate of candidates) {
    const found = SPEC_BY_SLUG.get(candidate)
    if (found) return toPublicProblemSpec(found)
  }

  return null
}

export function resolveBuiltInInternalSpec(input: {
  external_problem_slug?: string | null
  url?: string | null
  title?: string | null
}): InternalDSAProblemSpec | null {
  const pub = resolveBuiltInPublicSpec(input)
  return pub ? (SPEC_BY_SLUG.get(pub.slug) ?? null) : null
}

export function listAllPublicSpecs(): DSAProblemSpec[] {
  return DSA_PROBLEM_SPECS_CATALOG.map(toPublicProblemSpec)
}

export function listJavaBackendSpecs(): DSAProblemSpec[] {
  return DSA_PROBLEM_SPECS_CATALOG
    .filter((spec) => spec.collection === 'java-backend')
    .map(toPublicProblemSpec)
}
