import 'server-only'
import { z } from 'zod'
import { getDsaRunnerConfig } from '@/lib/env'
import { supportedCodeLanguageSchema } from './schema'
import type { SupportedCodeLanguage } from './specs-types'

export type ExecutionVerdict =
  | 'accepted'
  | 'wrong_answer'
  | 'compile_error'
  | 'runtime_error'
  | 'time_limit_exceeded'
  | 'memory_limit_exceeded'
  | 'internal_error'

export interface RunnerTestCaseInput {
  orderIndex: number
  inputText: string
  expectedOutput: string
}

export interface ExecuteCodeOptions {
  language: SupportedCodeLanguage
  sourceCode: string
  testCases: RunnerTestCaseInput[]
  timeLimitMs?: number
  redactOutputs?: boolean
}

export interface RunnerCaseResult {
  orderIndex: number
  passed: boolean
  status: string
  runtimeMs: number
  actualOutput?: string
  expectedOutput?: string
  stderr?: string
}

export interface ExecuteCodeResult {
  success: boolean
  verdict: ExecutionVerdict
  passedCount: number
  totalCount: number
  runtimeMs: number | null
  stderrExcerpt: string | null
  failedCaseIndex: number | null
  results: RunnerCaseResult[]
  error?: string
}

export interface DsaRunnerAdapter {
  preflight(): { configured: boolean; error?: string }
  execute(options: ExecuteCodeOptions): Promise<ExecuteCodeResult>
}

const workerExecuteRequestSchema = z.object({
  language: supportedCodeLanguageSchema,
  sourceCode: z.string().min(1).max(131072),
  testCases: z
    .array(
      z.object({
        orderIndex: z.number().int().min(0),
        inputText: z.string().max(32768),
        expectedOutput: z.string().max(32768),
      })
    )
    .min(1)
    .max(25),
  timeLimitMs: z.number().int().min(250).max(5000).default(2000),
  redactOutputs: z.boolean().default(true),
})

const workerExecuteResponseSchema = z.object({
  success: z.boolean(),
  verdict: z
    .enum([
      'accepted',
      'wrong_answer',
      'compile_error',
      'runtime_error',
      'time_limit_exceeded',
      'memory_limit_exceeded',
      'internal_error',
    ])
    .optional(),
  passedCount: z.number().int().min(0).optional(),
  totalCount: z.number().int().min(0).optional(),
  runtimeMs: z.number().int().min(0).nullable().optional(),
  stderrExcerpt: z.string().nullable().optional(),
  failedCaseIndex: z.number().int().min(0).nullable().optional(),
  results: z
    .array(
      z.object({
        orderIndex: z.number().int().min(0),
        passed: z.boolean(),
        status: z.string(),
        runtimeMs: z.number().int().min(0),
        actualOutput: z.string().optional(),
        expectedOutput: z.string().optional(),
        stderr: z.string().optional(),
      })
    )
    .optional(),
  error: z.string().optional(),
})

export class DockerDsaRunnerAdapter implements DsaRunnerAdapter {
  private readonly explicitConfig?: { workerUrl?: string; workerSecret?: string }

  constructor(config?: { workerUrl?: string; workerSecret?: string }) {
    this.explicitConfig = config
  }

  private resolveConfig(): { workerUrl: string | undefined; workerSecret: string | undefined } {
    const envCfg = getDsaRunnerConfig()
    const rawUrl =
      this.explicitConfig && this.explicitConfig.workerUrl !== undefined
        ? this.explicitConfig.workerUrl
        : envCfg.workerUrl
    const rawSecret =
      this.explicitConfig && this.explicitConfig.workerSecret !== undefined
        ? this.explicitConfig.workerSecret
        : envCfg.secret

    const workerUrl = rawUrl?.trim().replace(/\/+$/, '') || undefined
    const workerSecret = rawSecret?.trim() || undefined
    return { workerUrl, workerSecret }
  }

  preflight(): { configured: boolean; error?: string } {
    if (this.execute !== DockerDsaRunnerAdapter.prototype.execute) {
      return { configured: true }
    }
    const { workerUrl, workerSecret } = this.resolveConfig()
    if (!workerUrl || !workerSecret) {
      return {
        configured: false,
        error:
          'Isolated DSA execution worker is not configured (DSA_RUNNER_WORKER_URL / DSA_RUNNER_SECRET missing).',
      }
    }
    if (workerSecret.length < 16) {
      return {
        configured: false,
        error:
          'DSA_RUNNER_SECRET must be at least 16 characters.',
      }
    }
    return { configured: true }
  }

  async execute(options: ExecuteCodeOptions): Promise<ExecuteCodeResult> {
    const parsedReq = workerExecuteRequestSchema.safeParse({
      language: options.language,
      sourceCode: options.sourceCode,
      testCases: options.testCases,
      timeLimitMs: options.timeLimitMs ?? 2000,
      redactOutputs: options.redactOutputs ?? true,
    })

    if (!parsedReq.success) {
      return {
        success: false,
        verdict: 'internal_error',
        passedCount: 0,
        totalCount: options.testCases.length,
        runtimeMs: null,
        stderrExcerpt: `Validation failed: ${parsedReq.error.issues[0]?.message ?? 'Invalid payload'}`,
        failedCaseIndex: null,
        results: [],
        error: parsedReq.error.issues[0]?.message ?? 'Invalid runner payload',
      }
    }

    const { workerUrl, workerSecret } = this.resolveConfig()
    if (!workerUrl || !workerSecret || workerSecret.length < 16) {
      return {
        success: false,
        verdict: 'internal_error',
        passedCount: 0,
        totalCount: options.testCases.length,
        runtimeMs: null,
        stderrExcerpt:
          'Configuration Error: DSA_RUNNER_WORKER_URL and DSA_RUNNER_SECRET (min 16 chars) are required (fail-closed sandbox).',
        failedCaseIndex: null,
        results: [],
        error: 'Isolated DSA execution worker is not configured',
      }
    }

    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 25_000)

    try {
      const response = await fetch(`${workerUrl}/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Runner-Secret': workerSecret,
          Accept: 'application/json',
        },
        body: JSON.stringify(parsedReq.data),
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      if (response.status === 401 || response.status === 403) {
        return {
          success: false,
          verdict: 'internal_error',
          passedCount: 0,
          totalCount: options.testCases.length,
          runtimeMs: null,
          stderrExcerpt: 'Runner authentication failed: rejected shared secret.',
          failedCaseIndex: null,
          results: [],
          error: 'Runner worker authentication failed',
        }
      }

      const rawJson = await response.json().catch(() => null)
      const parsedResp = workerExecuteResponseSchema.safeParse(rawJson)
      if (!parsedResp.success) {
        return {
          success: false,
          verdict: 'internal_error',
          passedCount: 0,
          totalCount: options.testCases.length,
          runtimeMs: null,
          stderrExcerpt: 'Malformed JSON response from DSA runner worker.',
          failedCaseIndex: null,
          results: [],
          error: 'Malformed runner response',
        }
      }

      const d = parsedResp.data
      if (!response.ok || !d.success) {
        return {
          success: false,
          verdict: d.verdict ?? 'internal_error',
          passedCount: d.passedCount ?? 0,
          totalCount: d.totalCount ?? options.testCases.length,
          runtimeMs: d.runtimeMs ?? null,
          stderrExcerpt: d.stderrExcerpt ?? d.error ?? `Worker error (HTTP ${response.status})`,
          failedCaseIndex: d.failedCaseIndex ?? null,
          results: d.results ?? [],
          error: d.error ?? 'Execution failed',
        }
      }

      return {
        success: true,
        verdict: d.verdict ?? 'internal_error',
        passedCount: d.passedCount ?? 0,
        totalCount: d.totalCount ?? options.testCases.length,
        runtimeMs: d.runtimeMs ?? null,
        stderrExcerpt: d.stderrExcerpt ?? null,
        failedCaseIndex: d.failedCaseIndex ?? null,
        results: parsedReq.data.redactOutputs ? [] : (d.results ?? []),
      }
    } catch (err: unknown) {
      clearTimeout(timeoutId)
      const isAbort = err instanceof Error && err.name === 'AbortError'
      return {
        success: false,
        verdict: isAbort ? 'time_limit_exceeded' : 'internal_error',
        passedCount: 0,
        totalCount: options.testCases.length,
        runtimeMs: null,
        stderrExcerpt: isAbort
          ? 'Code runner request timed out.'
          : err instanceof Error
            ? err.message
            : 'Unable to reach isolated DSA runner worker.',
        failedCaseIndex: null,
        results: [],
        error: isAbort ? 'Runner request timed out' : 'Runner worker unavailable',
      }
    }
  }
}

export class MockDsaRunnerAdapter implements DsaRunnerAdapter {
  private readonly responder?: (options: ExecuteCodeOptions) => ExecuteCodeResult

  constructor(responder?: (options: ExecuteCodeOptions) => ExecuteCodeResult) {
    this.responder = responder
  }

  preflight() {
    return { configured: true }
  }

  async execute(options: ExecuteCodeOptions): Promise<ExecuteCodeResult> {
    if (this.responder) return this.responder(options)
    return {
      success: true,
      verdict: 'accepted',
      passedCount: options.testCases.length,
      totalCount: options.testCases.length,
      runtimeMs: 12,
      stderrExcerpt: null,
      failedCaseIndex: null,
      results: options.redactOutputs
        ? []
        : options.testCases.map((tc) => ({
            orderIndex: tc.orderIndex,
            passed: true,
            status: 'passed',
            runtimeMs: 12,
            actualOutput: tc.expectedOutput,
            expectedOutput: tc.expectedOutput,
          })),
    }
  }
}

export const defaultDsaRunner: DsaRunnerAdapter = new DockerDsaRunnerAdapter()
