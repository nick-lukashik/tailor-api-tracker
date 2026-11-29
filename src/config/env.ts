import { z } from 'zod'
import {
    baseEnvSchema,
    defineEnv,
    metricsEnvSchema,
    postgresEnvSchema,
    rabbitEnvSchema,
} from '../common/config/define-env.js'

/** `token`: access tokens of id-api; `open`: no accounts, everyone is one local person. */
export const accessModes = [
    'token',
    'open',
] as const

/** Every variable this service reads. Nothing else touches process.env. */
export const envSchema = baseEnvSchema
    .extend(postgresEnvSchema.shape)
    .extend(rabbitEnvSchema.shape)
    .extend(metricsEnvSchema.shape)
    .extend({
        /** `open` is for local stands and e2e only: no token is asked for. Refused in production. */
        ACCESS_MODE: z.enum(accessModes).default('token'),
        /** Access tokens of id-api (JWKS, issuer, audience). */
        ID_JWKS_URL: z.url().default('http://id-api.prod.svc/.well-known/jwks.json'),
        TOKEN_ISSUER: z.url().default('https://id.nick-lukashik.com'),
        TOKEN_AUDIENCE: z.string().min(1).default('nick-lukashik'),
        /** tailor-api-catalog: a vacancy the copies have not seen yet. */
        CATALOG_URL: z.url().default('http://tailor-api-catalog.prod.svc'),
        /** The INTERNAL_API_TOKEN of tailor-api-catalog. */
        CATALOG_TOKEN: z.string().min(32, {
            error: 'at least 32 characters (the INTERNAL_API_TOKEN of tailor-api-catalog)',
        }),
    })
    .refine(value => !(value.ACCESS_MODE === 'open' && value.NODE_ENV === 'production'), {
        error: 'ACCESS_MODE=open is for local stands and tests only, never in production',
        path: [
            'ACCESS_MODE',
        ],
    })

export type Env = z.output<typeof envSchema>

export const env = defineEnv(envSchema)
