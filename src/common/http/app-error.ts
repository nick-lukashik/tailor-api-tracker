import { z } from 'zod'

/** Stable machine-readable error codes of the HTTP contract and their statuses. */
export const errorStatus = {
    VALIDATION_FAILED: 400,
    /** No valid access token: refresh and retry, or sign in. */
    UNAUTHORIZED: 401,
    /** A valid token without what the route needs: a role or a permission. */
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    /** The change is based on a state that is no longer current. */
    CONFLICT: 409,
    PAYLOAD_TOO_LARGE: 413,
    /** Valid input that cannot be turned into the result asked for. */
    UNPROCESSABLE: 422,
    RATE_LIMITED: 429,
    INTERNAL: 500,
    /** A dependency is down or over its time budget (lock, statement, pool wait); safe to retry later. */
    UNAVAILABLE: 503,
    /** The whole request exceeded its budget; a write may still have been applied. */
    TIMEOUT: 504,
} as const
export type ErrorCode = keyof typeof errorStatus

export type ErrorDetail = {
    path: string
    message: string
    /** Machine-readable: what is wrong (`invalid_type`, `too_big`, `duplicate_id`, …). */
    code?: string
}

/** The body of every error response. */
export const errorBodySchema = z
    .object({
        code: z.enum(
            Object.keys(errorStatus) as [
                ErrorCode,
                ...ErrorCode[],
            ],
        ),
        message: z.string(),
        details: z
            .array(
                z.object({
                    path: z.string(),
                    message: z.string(),
                    /** Machine-readable: what is wrong (`invalid_type`, `too_big`, `unrecognized_keys`, `duplicate_id`, `unknown_employment`, …). */
                    code: z.string().optional(),
                }),
            )
            .optional(),
        requestId: z.string(),
    })
    .meta({
        id: 'Error',
    })
export type ErrorBody = z.infer<typeof errorBodySchema>

export type AppErrorOptions = {
    cause?: unknown
    /** Seconds for the `retry-after` header: when a retry may succeed. */
    retryAfterSec?: number
    /** Machine-readable fields added to the body next to the contract ones, e.g. `currentVersion` of a conflict. */
    extra?: Record<string, string | number | boolean | null>
}

/** A domain error with a stable code. Its message goes to clients: no secrets, SQL or stack. */
export class AppError extends Error {
    readonly retryAfterSec?: number
    readonly extra?: AppErrorOptions['extra']

    constructor(
        readonly code: ErrorCode,
        message: string,
        readonly details?: ErrorDetail[],
        options?: AppErrorOptions,
    ) {
        super(
            message,
            options?.cause === undefined
                ? undefined
                : {
                      cause: options.cause,
                  },
        )
        this.name = 'AppError'
        this.retryAfterSec = options?.retryAfterSec
        this.extra = options?.extra
    }

    get status(): number {
        return errorStatus[this.code]
    }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`)
