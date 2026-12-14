import type { SupportedCodeLanguage } from './specs-types'

function buildJavaMergedSource(userCode: string, driverCode: string): string {
  const imports = new Set<string>()

  const extractAndClean = (src: string, stripPublicUserClass: boolean): string => {
    const lines = src.replace(/\r\n/g, '\n').split('\n')
    const kept: string[] = []
    for (const ln of lines) {
      const trimmed = ln.trim()
      if (/^package\s+[^;]+;\s*$/.test(trimmed)) {
        // Drop custom package statements so compiled unit lives in default package alongside Main
        continue
      }
      if (/^import\s+(?:static\s+)?[^;]+;\s*$/.test(trimmed)) {
        imports.add(trimmed)
        continue
      }
      if (stripPublicUserClass) {
        // Allow user code copied with `public class Solution` inside Main.java compilation unit
        kept.push(
          ln.replace(
            /^(\s*)public\s+(class|interface|enum)\s+(?!Main\b)/,
            '$1$2 '
          )
        )
      } else {
        kept.push(ln)
      }
    }
    return kept.join('\n').trim()
  }

  const cleanUser = extractAndClean(userCode, true)
  const cleanDriver = extractAndClean(driverCode, false)
  const sortedImports = Array.from(imports).sort().join('\n')

  return [sortedImports, cleanUser, cleanDriver].filter(Boolean).join('\n\n')
}

function buildCppMergedSource(userCode: string, driverCode: string): string {
  const includes = new Set<string>()
  let hasUsingNamespaceStd = false

  const extract = (src: string): string => {
    const lines = src.replace(/\r\n/g, '\n').split('\n')
    const kept: string[] = []
    for (const ln of lines) {
      const trimmed = ln.trim()
      if (/^#\s*include\s*[<"][^>"]+[>"]/.test(trimmed)) {
        includes.add(trimmed)
        continue
      }
      if (/^using\s+namespace\s+std\s*;\s*$/.test(trimmed)) {
        hasUsingNamespaceStd = true
        continue
      }
      kept.push(ln)
    }
    return kept.join('\n').trim()
  }

  const cleanUser = extract(userCode)
  const cleanDriver = extract(driverCode)
  const headerLines = [
    ...Array.from(includes).sort(),
    ...(hasUsingNamespaceStd ? ['using namespace std;'] : []),
  ].join('\n')

  return [headerLines, cleanUser, cleanDriver].filter(Boolean).join('\n\n')
}

/**
 * Deterministically merges candidate solution code with a problem spec's test driver
 * while lifting imports/includes cleanly to compilation-unit scope.
 */
export function buildExecutionSource(
  language: SupportedCodeLanguage,
  userCode: string,
  driverCode: string
): string {
  if (language === 'Java') {
    return buildJavaMergedSource(userCode, driverCode)
  }
  if (language === 'C++') {
    return buildCppMergedSource(userCode, driverCode)
  }
  return `${userCode.trim()}\n\n${driverCode.trim()}`
}
