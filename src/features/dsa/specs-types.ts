export const SUPPORTED_CODE_LANGUAGES = [
  'Java',
  'C++',
  'Python',
  'JavaScript',
] as const

export type SupportedCodeLanguage = (typeof SUPPORTED_CODE_LANGUAGES)[number]

export const DEFAULT_GENERIC_STARTER_CODE: Record<SupportedCodeLanguage, string> = {
  Java: `import java.util.*;

class Solution {
    public static void main(String[] args) {
        // Implement and trace your Java solution here
    }
}`,
  'C++': `#include <iostream>
#include <vector>
using namespace std;

int main() {
    // Implement and trace your C++ solution here
    return 0;
}`,
  Python: `def solve():
    # Implement and trace your Python solution here
    pass

if __name__ == "__main__":
    solve()`,
  JavaScript: `function solve() {
  // Implement and trace your JavaScript solution here
}

solve();`,
}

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
  driverCode?: Record<SupportedCodeLanguage, string>
  sampleTests: ProblemTestCase[]
  timeLimitMs: number
  memoryLimitKb: number
}

export interface InternalDSAProblemSpec extends DSAProblemSpec {
  driverCode: Record<SupportedCodeLanguage, string>
  hiddenTests: HiddenTestCase[]
}

/** Public-facing projection stripped of hidden test cases and execution drivers for client/RSC rendering. */
export function toPublicProblemSpec(spec: InternalDSAProblemSpec): DSAProblemSpec {
  const { hiddenTests: _hidden, driverCode: _driver, ...publicSpec } = spec
  void _hidden
  void _driver
  return publicSpec
}
