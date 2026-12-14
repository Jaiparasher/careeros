import type { SupabaseClient } from '@supabase/supabase-js'
import type { SupportedCodeLanguage } from './specs-types'

export interface QuestionCodeDraftsResult {
  drafts: Partial<Record<SupportedCodeLanguage, string>>
  lastUpdatedLanguage: SupportedCodeLanguage | null
  schemaReady: boolean
}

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

export function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  const msg = err.message ?? ''
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    msg.includes('dsa_code_drafts') ||
    msg.includes('schema cache')
  )
}

/**
 * Loads saved per-language code drafts for the authenticated owner of a question.
 * Falls back cleanly when migration 0020 has not yet been applied or on minimal unit mocks.
 */
export async function fetchQuestionCodeDrafts(
  supabase: SupabaseClient,
  userId: string,
  questionId: string
): Promise<QuestionCodeDraftsResult> {
  if (typeof supabase?.from !== 'function') {
    return { drafts: {}, lastUpdatedLanguage: null, schemaReady: false }
  }

  try {
    const { data, error } = await supabase
      .from('dsa_code_drafts')
      .select('language, code, updated_at')
      .eq('user_id', userId)
      .eq('question_id', questionId)
      .order('updated_at', { ascending: false })

    if (error) {
      if (isMissingTableError(error)) {
        return { drafts: {}, lastUpdatedLanguage: null, schemaReady: false }
      }
      throw new Error(`fetchQuestionCodeDrafts: ${error.message}`)
    }

    const drafts: Partial<Record<SupportedCodeLanguage, string>> = {}
    let lastUpdatedLanguage: SupportedCodeLanguage | null = null

    for (const row of data ?? []) {
      const lang = row.language as SupportedCodeLanguage
      if (!lastUpdatedLanguage) lastUpdatedLanguage = lang
      if (typeof row.code === 'string') {
        drafts[lang] = row.code
      }
    }

    return { drafts, lastUpdatedLanguage, schemaReady: true }
  } catch {
    return { drafts: {}, lastUpdatedLanguage: null, schemaReady: false }
  }
}
