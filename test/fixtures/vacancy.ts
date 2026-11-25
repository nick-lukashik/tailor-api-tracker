import { uuidv7 } from '../../src/common/ids.js'
import { type CatalogVacancy, vacancyClosedV1, vacancyUpsertedV1 } from '../../src/pool/pool.events.js'

/** An invented vacancy summary of the catalog. */
export const catalogVacancy = (overrides: Partial<CatalogVacancy> = {}): CatalogVacancy => ({
    id: uuidv7(),
    state: 'open',
    version: 1,
    url: 'https://jobs.example.com/backend-engineer',
    duplicateOf: null,
    title: 'Senior Backend Engineer',
    company: 'Example Labs',
    role: 'backend',
    primaryTech: 'TypeScript',
    remote: 'remote',
    location: 'Europe',
    aiRequirements: false,
    technologies: [
        'TypeScript',
        'PostgreSQL',
    ],
    ...overrides,
})

export const upsertedEvent = (vacancy: CatalogVacancy, rawId: string | null, addedBy: string | null = null) =>
    vacancyUpsertedV1.create({
        aggregateId: vacancy.id,
        payload: {
            vacancyId: vacancy.id,
            version: vacancy.version,
            outcome: 'created',
            rawId,
            addedBy,
            vacancy,
        },
    })

export const closedEvent = (vacancy: CatalogVacancy) =>
    vacancyClosedV1.create({
        aggregateId: vacancy.id,
        payload: {
            vacancyId: vacancy.id,
            vacancy: {
                ...vacancy,
                state: 'closed',
            },
        },
    })
