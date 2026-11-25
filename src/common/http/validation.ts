import type { StandardSchemaV1 } from '@standard-schema/spec'
import { AppError, type ErrorDetail } from './app-error.js'

/** `a.b.0.c` from a Standard Schema issue path; empty for the value itself. */
export function issuePath(issue: StandardSchemaV1.Issue): string {
    return (issue.path ?? [])
        .map(segment => (typeof segment === 'object' ? String(segment.key) : String(segment)))
        .join('.')
}

/**
 * A machine-readable code of an issue: a schema's own (`params.code`, set by
 * the profile's cross-checks), else Zod's issue code (`invalid_type`,
 * `too_big`, `unrecognized_keys`, …), else `invalid`.
 */
export function issueCode(issue: StandardSchemaV1.Issue): string {
    const raw = issue as StandardSchemaV1.Issue & {
        code?: unknown
        params?: {
            code?: unknown
        }
    }
    const code = typeof raw.params?.code === 'string' ? raw.params.code : raw.code
    return typeof code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'invalid'
}

/** For StandardSchemaValidationPipe: every issue becomes one `details` entry. */
export function validationException(issues: readonly StandardSchemaV1.Issue[]): AppError {
    const details: ErrorDetail[] = issues.map(issue => ({
        path: issuePath(issue),
        message: issue.message,
        code: issueCode(issue),
    }))
    return new AppError('VALIDATION_FAILED', 'Request validation failed', details)
}
