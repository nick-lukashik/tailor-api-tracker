import { Module } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { AccessModule } from './access/access.module.js'
import { AgendaModule } from './agenda/agenda.module.js'
import { DatabaseModule } from './common/database/database.module.js'
import { HealthModule } from './common/health/health.module.js'
import { createLoggerModule } from './common/logging/logger.module.js'
import { MessagingModule } from './common/messaging/messaging.module.js'
import { eventsExchange } from './common/messaging/topology.js'
import { MetricsModule } from './common/metrics/metrics.module.js'
import { appConfig, dbConfig, rabbitConfig } from './config/config.js'
import { AppConfigModule } from './config/config.module.js'
import * as schema from './db/schema.js'
import { TRACKER_PRODUCER } from './pool/pool.events.js'
import { PoolModule } from './pool/pool.module.js'

type App = ConfigType<typeof appConfig>

/**
 * The base every service needs, then this service's own: access (id tokens or
 * the open mode), RabbitMQ for the events it consumes (inbox) and publishes
 * (outbox), and the pool. No pg-boss: every change is made in the request's
 * or the consumer's own transaction.
 */
@Module({
    imports: [
        AppConfigModule,
        createLoggerModule({
            inject: [
                appConfig.KEY,
            ],
            useFactory: (app: App) => ({
                service: app.service,
                version: app.version,
                level: app.logLevel,
            }),
        }),
        HealthModule.forRootAsync({
            inject: [
                appConfig.KEY,
            ],
            useFactory: (app: App) => ({
                shutdownDelayMs: app.shutdownDelayMs,
            }),
        }),
        MetricsModule.forRootAsync({
            inject: [
                appConfig.KEY,
            ],
            useFactory: (app: App) => ({
                service: app.service,
                version: app.version,
                port: app.metricsPort,
            }),
        }),
        DatabaseModule.forRootAsync({
            schema,
            inject: [
                dbConfig.KEY,
                appConfig.KEY,
            ],
            useFactory: (db: ConfigType<typeof dbConfig>, app: App) => ({
                url: db.url,
                max: db.max,
                applicationName: app.service,
            }),
        }),
        MessagingModule.forRootAsync({
            inject: [
                rabbitConfig.KEY,
                appConfig.KEY,
            ],
            useFactory: (rabbit: ConfigType<typeof rabbitConfig>, app: App) => ({
                url: rabbit.url,
                connectionName: app.service,
                exchanges: [
                    eventsExchange(TRACKER_PRODUCER),
                ],
            }),
        }),
        AccessModule,
        PoolModule,
        AgendaModule,
    ],
})
export class AppModule {}
