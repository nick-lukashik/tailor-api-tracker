import { type ChannelModel, connect } from 'amqplib'
import { type Envelope, envelopeSchema } from '../src/common/messaging/event.js'
import { eventsExchange } from '../src/common/messaging/topology.js'

/**
 * The other end of the bus in a test: `listen` collects what a producer
 * publishes (a temporary queue bound to its exchange), `publish` sends an
 * event as another service would.
 */
export async function connectBus(url: string) {
    const connection: ChannelModel = await connect(url)
    const channel = await connection.createConfirmChannel()

    return {
        /** Events of `producer` from now on; `next(type)` waits for one, `seen()` lists them. */
        listen: async (producer: string) => {
            const exchange = eventsExchange(producer)
            await channel.assertExchange(exchange, 'topic', {
                durable: true,
            })
            const { queue } = await channel.assertQueue('', {
                exclusive: true,
                autoDelete: true,
            })
            await channel.bindQueue(queue, exchange, '#')
            const events: Envelope[] = []
            await channel.consume(
                queue,
                message => {
                    if (message) events.push(envelopeSchema.parse(JSON.parse(message.content.toString('utf8'))))
                },
                {
                    noAck: true,
                },
            )
            return {
                seen: () => [
                    ...events,
                ],
                next: async (match: (event: Envelope) => boolean, timeoutMs = 10_000): Promise<Envelope> => {
                    const deadline = Date.now() + timeoutMs
                    for (;;) {
                        const found = events.find(match)
                        if (found) return found
                        if (Date.now() > deadline) throw new Error('no such event within the timeout')
                        await new Promise(resolve => setTimeout(resolve, 25))
                    }
                },
            }
        },
        publish: async (event: Envelope) => {
            const exchange = eventsExchange(event.producer)
            await channel.assertExchange(exchange, 'topic', {
                durable: true,
            })
            channel.publish(exchange, event.type, Buffer.from(JSON.stringify(event)), {
                persistent: true,
                contentType: 'application/json',
                messageId: event.eventId,
                type: event.type,
            })
            await channel.waitForConfirms()
        },
        /**
         * Empties these queues and their retry tiers, if they exist: events left
         * by an earlier run (or another service's tests on the same vhost) must
         * not reach a consumer while the tables are being truncated.
         */
        purge: async (queues: string[]) => {
            for (const queue of queues)
                for (const name of [
                    queue,
                    ...[
                        0,
                        1,
                        2,
                    ].map(tier => `${queue}.retry.${tier}`),
                ]) {
                    const probe = await connection.createChannel()
                    probe.on('error', () => undefined)
                    try {
                        await probe.checkQueue(name)
                        await probe.purgeQueue(name)
                        await probe.close()
                    } catch {
                        // No such queue yet: nothing to purge; the channel is closed by the broker.
                    }
                }
        },
        close: async () => {
            await channel.close().catch(() => undefined)
            await connection.close().catch(() => undefined)
        },
    }
}
export type TestBus = Awaited<ReturnType<typeof connectBus>>
