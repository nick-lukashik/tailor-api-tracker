import { z } from 'zod'
import { defineEvent } from '../common/messaging/event.js'
import { fits, groups, statuses } from './statuses.js'

/** The producer name of this service's events: exchange `tailor-tracker.events`. */
export const TRACKER_PRODUCER = 'tailor-tracker'
/** tailor-api-catalog: the base of vacancies. */
export const CATALOG_PRODUCER = 'tailor-catalog'
/** tailor-api-generator: matches. */
export const GENERATOR_PRODUCER = 'tailor-generator'

/**
 * The part of the catalog's vacancy summary this service keeps. Loose: the
 * catalog may add fields; only these are read.
 */
export const catalogVacancySchema = z.looseObject({
    id: z.uuid(),
    state: z.string(),
    version: z.number().int(),
    url: z.string().nullable(),
    duplicateOf: z.uuid().nullable(),
    title: z.string().nullable(),
    company: z.string().nullable(),
    role: z.string(),
    primaryTech: z.string().nullable(),
    remote: z.string(),
    location: z.string().nullable(),
    aiRequirements: z.boolean(),
    technologies: z.array(z.string()),
})
export type CatalogVacancy = z.output<typeof catalogVacancySchema>

/** The contract of tailor-api-catalog: a raw item became a vacancy of the base, or met one. */
export const vacancyUpsertedV1 = defineEvent(
    'catalog.vacancy.upserted.v1',
    CATALOG_PRODUCER,
    z.object({
        vacancyId: z.uuid(),
        version: z.number().int().min(1),
        outcome: z.string(),
        rawId: z.uuid().nullable(),
        addedBy: z.uuid().nullable(),
        vacancy: catalogVacancySchema,
    }),
)

/** The contract of tailor-api-catalog: a vacancy is no longer open. */
export const vacancyClosedV1 = defineEvent(
    'catalog.vacancy.closed.v1',
    CATALOG_PRODUCER,
    z.object({
        vacancyId: z.uuid(),
        vacancy: catalogVacancySchema,
    }),
)

/** The contract of tailor-api-generator: a match of a person and a vacancy is ready. */
export const matchReadyV1 = defineEvent(
    'generator.match.ready.v1',
    GENERATOR_PRODUCER,
    z.object({
        matchId: z.uuid(),
        userId: z.uuid(),
        vacancyId: z.uuid(),
        vacancyVersion: z.number().int(),
        applicationId: z.uuid().nullable(),
        profileVersion: z.number().int(),
        group: z.enum(groups),
        fit: z.enum(fits),
        score: z.number(),
        baseCvCoversMusts: z.boolean(),
        missingSkills: z.array(z.string()),
        redFlags: z.array(z.string()),
        finishedAt: z.iso.datetime(),
    }),
)

/**
 * Public contract: a person has a new application with a vacancy of the base
 * (added with it, or a link of it that became the vacancy). tailor-api-generator
 * may match it.
 */
export const applicationCreatedV1 = defineEvent(
    'tracker.application.created.v1',
    TRACKER_PRODUCER,
    z.object({
        applicationId: z.uuid(),
        userId: z.uuid(),
        vacancyId: z.uuid(),
        status: z.enum(statuses),
        group: z.enum(groups).nullable(),
        priority: z.number().int().nullable(),
        /** Always `person` now; `import` stays in the contract for consumers of older events. */
        origin: z.enum([
            'person',
            'import',
        ]),
    }),
)

/**
 * Public contract: an application moved to another status. Hyphen, not underscore: the platform's event
 * names are lowercase words with hyphens (`EVENT_TYPE` in `src/common/messaging/event.ts`).
 */
export const applicationStatusChangedV1 = defineEvent(
    'tracker.application.status-changed.v1',
    TRACKER_PRODUCER,
    z.object({
        applicationId: z.uuid(),
        userId: z.uuid(),
        /** Null while the application has no vacancy yet. */
        vacancyId: z.uuid().nullable(),
        from: z.enum(statuses),
        to: z.enum(statuses),
        at: z.iso.datetime(),
    }),
)
