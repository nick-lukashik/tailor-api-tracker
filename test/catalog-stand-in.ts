import { createServer, type Server } from 'node:http'
import type { CatalogVacancy } from '../src/pool/pool.events.js'

export type CatalogStandIn = Awaited<ReturnType<typeof startCatalog>>

/**
 * `GET /api/v1/internal/vacancies/:id` of tailor-api-catalog: the cards put
 * here, 404 for others, 401 without the token the harness gives the service.
 */
export async function startCatalog(token = 'test-catalog-token-0123456789abcdef') {
    const cards = new Map<string, CatalogVacancy>()
    const calls: string[] = []
    const server: Server = createServer((request, response) => {
        const match = /^\/api\/v1\/internal\/vacancies\/([^/?]+)$/.exec(request.url ?? '')
        calls.push(request.url ?? '')
        response.setHeader('content-type', 'application/json')
        if (request.headers.authorization !== `Bearer ${token}`) {
            response.statusCode = 401
            response.end(
                JSON.stringify({
                    code: 'UNAUTHORIZED',
                    message: 'Unauthorized',
                }),
            )
            return
        }
        const card = match?.[1] ? cards.get(decodeURIComponent(match[1])) : undefined
        if (!card) {
            response.statusCode = 404
            response.end(
                JSON.stringify({
                    code: 'NOT_FOUND',
                    message: 'Vacancy not found',
                }),
            )
            return
        }
        response.end(
            JSON.stringify({
                vacancy: card,
                document: {},
            }),
        )
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    return {
        url: `http://127.0.0.1:${address.port}`,
        put: (vacancy: CatalogVacancy) => cards.set(vacancy.id, vacancy),
        calls,
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    }
}
