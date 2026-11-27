import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common'
import type { z } from 'zod'
import { DB } from '../common/database/database.js'
import type { Envelope } from '../common/messaging/event.js'
import { processOnce } from '../common/messaging/inbox.js'
import { OutboxRelay } from '../common/messaging/outbox-relay.js'
import { PermanentError, RabbitMq } from '../common/messaging/rabbitmq.js'
import { defineQueue } from '../common/messaging/topology.js'
import type { Db, Tx } from '../db/types.js'
import {
    CATALOG_PRODUCER,
    GENERATOR_PRODUCER,
    matchReadyV1,
    vacancyClosedV1,
    vacancyUpsertedV1,
} from './pool.events.js'
import { PoolService } from './pool.service.js'

/** The catalog's vacancies: copies, and links of applications that became vacancies. */
export const catalogQueue = defineQueue('tailor-api-tracker.catalog-vacancies', [
    {
        producer: CATALOG_PRODUCER,
        types: [
            vacancyUpsertedV1.type,
            vacancyClosedV1.type,
        ],
    },
])

/** The generator's matches: the latest one of each application. */
export const matchesQueue = defineQueue('tailor-api-tracker.matches', [
    {
        producer: GENERATOR_PRODUCER,
        types: [
            matchReadyV1.type,
        ],
    },
])

/**
 * The events this service reacts to. Each effect commits with its inbox row
 * and the events it causes (`processOnce`): a redelivered event changes
 * nothing.
 */
@Injectable()
export class PoolConsumers implements OnApplicationBootstrap {
    private readonly logger = new Logger(PoolConsumers.name)

    constructor(
        @Inject(DB) private readonly db: Db,
        private readonly pool: PoolService,
        private readonly rabbit: RabbitMq,
        private readonly relay: OutboxRelay,
    ) {}

    async onApplicationBootstrap() {
        await this.rabbit.subscribe(catalogQueue, async event => {
            await this.handle(catalogQueue.name, event)
        })
        await this.rabbit.subscribe(matchesQueue, async event => {
            await this.handle(matchesQueue.name, event)
        })
    }

    async handle(consumer: string, envelope: Envelope): Promise<'processed' | 'duplicate'> {
        const apply = this.effectOf(envelope)
        const outcome = await processOnce(
            this.db,
            {
                consumer,
                eventId: envelope.eventId,
                type: envelope.type,
            },
            apply,
        )
        if (outcome === 'processed') this.relay.kick()
        return outcome
    }

    /** What an event does; an event this service cannot read goes to the DLQ. */
    private effectOf(envelope: Envelope): (tx: Tx) => Promise<void> {
        const parse = <S extends z.ZodType>(schema: S): z.output<S> => {
            const parsed = schema.safeParse(envelope)
            if (!parsed.success) throw new PermanentError('invalid payload')
            return parsed.data
        }
        switch (envelope.type) {
            case vacancyUpsertedV1.type: {
                const event = parse(vacancyUpsertedV1.schema)
                return async tx => {
                    const linked = await this.pool.onUpserted(tx, event.payload)
                    if (linked)
                        this.logger.log(
                            {
                                vacancyId: event.payload.vacancyId,
                                rawId: event.payload.rawId,
                                linked,
                            },
                            'Waiting applications got their vacancy',
                        )
                }
            }
            case vacancyClosedV1.type: {
                const event = parse(vacancyClosedV1.schema)
                return tx => this.pool.onClosed(tx, event.payload)
            }
            case matchReadyV1.type: {
                const event = parse(matchReadyV1.schema)
                return async tx => {
                    await this.pool.onMatchReady(tx, event.payload)
                }
            }
            default:
                throw new PermanentError(`unexpected event type ${envelope.type}`)
        }
    }
}
