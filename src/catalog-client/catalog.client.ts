import { Inject, Injectable } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { z } from 'zod'
import { AppError, notFound } from '../common/http/app-error.js'
import { catalogConfig } from '../config/config.js'
import { type CatalogVacancy, catalogVacancySchema } from '../pool/pool.events.js'

/** One request to tailor-api-catalog. */
export const CATALOG_TIMEOUT_MS = 5_000

const cardSchema = z.looseObject({
    vacancy: catalogVacancySchema,
})

/**
 * Vacancies are owned by tailor-api-catalog. Its events keep this service's
 * copies; a vacancy the copies have not seen (added before this service
 * listened) is asked once over HTTP, with the catalog's service token.
 */
@Injectable()
export class CatalogClient {
    constructor(@Inject(catalogConfig.KEY) private readonly config: ConfigType<typeof catalogConfig>) {}

    async vacancy(vacancyId: string): Promise<CatalogVacancy> {
        const deadline = AbortSignal.timeout(CATALOG_TIMEOUT_MS)
        let response: Response
        let body: unknown
        try {
            response = await fetch(`${this.config.url}/api/v1/internal/vacancies/${encodeURIComponent(vacancyId)}`, {
                headers: {
                    authorization: `Bearer ${this.config.token}`,
                    accept: 'application/json',
                },
                signal: deadline,
            })
            body = await response.json().catch(() => undefined)
        } catch {
            throw new AppError('UNAVAILABLE', 'tailor-api-catalog is unavailable, retry later')
        }
        if (response.status === 404) throw notFound('Vacancy')
        const card = response.ok ? cardSchema.safeParse(body) : undefined
        if (!card?.success) throw new AppError('UNAVAILABLE', 'tailor-api-catalog failed, retry later')
        return card.data.vacancy
    }

    async ping(): Promise<void> {
        const response = await fetch(`${this.config.url}/health/live`, {
            signal: AbortSignal.timeout(2_000),
        })
        if (!response.ok) throw new Error(`status ${response.status}`)
    }
}
