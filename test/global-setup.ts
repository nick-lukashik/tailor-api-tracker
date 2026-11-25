import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { RabbitMQContainer } from '@testcontainers/rabbitmq'
import type { TestProject } from 'vitest/node'
import { migrateDatabase } from '../src/db/migrations.js'
import { IMAGES } from './containers.js'

declare module 'vitest' {
    // biome-ignore lint/style/useConsistentTypeDefinitions: module augmentation merges only with an interface
    export interface ProvidedContext {
        databaseUrl: string
        rabbitmqUrl: string
    }
}

/**
 * Postgres and RabbitMQ once per run: TEST_DATABASE_URL and TEST_RABBITMQ_URL
 * when both are set (the org build workflow exports them for its service
 * containers), else Testcontainers. Plain DATABASE_URL and RABBITMQ_URL are
 * never used: the tests truncate tables and delete queues, so a shell that
 * happens to export them cannot hit real ones. Migrations run first.
 */
export default async function setup(project: TestProject) {
    let databaseUrl = process.env.TEST_DATABASE_URL
    let rabbitmqUrl = process.env.TEST_RABBITMQ_URL
    let teardown = async () => {}

    if (!databaseUrl || !rabbitmqUrl) {
        const [postgres, rabbitmq] = await Promise.all([
            new PostgreSqlContainer(IMAGES.postgres).start(),
            new RabbitMQContainer(IMAGES.rabbitmq).start(),
        ])
        databaseUrl = postgres.getConnectionUri()
        rabbitmqUrl = rabbitmq.getAmqpUrl()
        teardown = async () => {
            await Promise.all([
                postgres.stop(),
                rabbitmq.stop(),
            ])
        }
    }

    await migrateDatabase(databaseUrl)
    project.provide('databaseUrl', databaseUrl)
    project.provide('rabbitmqUrl', rabbitmqUrl)
    return teardown
}
