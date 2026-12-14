export const SUPPORTED_CODE_LANGUAGES = [
  'Java',
  'C++',
  'Python',
  'JavaScript',
] as const

export type SupportedCodeLanguage = (typeof SUPPORTED_CODE_LANGUAGES)[number]

export interface ProblemExample {
  input: string
  output: string
  explanation?: string
}

export interface ProblemHint {
  level: 1 | 2 | 3
  title: string
  body: string
}

export interface ProblemTestCase {
  orderIndex: number
  inputText: string
  expectedOutput: string
  explanation?: string
}

export interface HiddenTestCase {
  orderIndex: number
  inputText: string
  expectedOutput: string
}

export interface ProblemEditorial {
  approachTitle: string
  summary: string
  walkthroughSteps: string[]
  timeComplexity: string
  spaceComplexity: string
  commonMistakes: string[]
}

export interface DSAProblemSpec {
  slug: string
  title: string
  difficulty: 'easy' | 'medium' | 'hard'
  patterns: string[]
  collection: 'core-dsa' | 'java-backend'
  estimatedMinutes: number
  isSystem: boolean
  statementMd: string
  constraints: string[]
  examples: ProblemExample[]
  hints: ProblemHint[]
  editorial: ProblemEditorial
  optimalTimeComplexity: string
  optimalSpaceComplexity: string
  starterCode: Record<SupportedCodeLanguage, string>
  driverCode: Record<SupportedCodeLanguage, string>
  sampleTests: ProblemTestCase[]
  timeLimitMs: number
  memoryLimitKb: number
}

export interface InternalDSAProblemSpec extends DSAProblemSpec {
  hiddenTests: HiddenTestCase[]
}

/** Public-facing projection stripped of hidden test cases for client/RSC rendering. */
export function toPublicProblemSpec(spec: InternalDSAProblemSpec): DSAProblemSpec {
  const { hiddenTests: _hidden, ...publicSpec } = spec
  void _hidden
  return publicSpec
}
