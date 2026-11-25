import { Module } from '@nestjs/common'
import { CatalogClient } from '../catalog-client/catalog.client.js'
import { PoolConsumers } from './pool.consumers.js'
import { PoolController } from './pool.controller.js'
import { PoolRepository } from './pool.repository.js'
import { PoolService } from './pool.service.js'

/** The person's pool: the API, the consumers of the catalog's and the generator's events. */
@Module({
    controllers: [
        PoolController,
    ],
    providers: [
        PoolRepository,
        PoolService,
        PoolConsumers,
        CatalogClient,
    ],
    exports: [
        PoolRepository,
        PoolService,
    ],
})
export class PoolModule {}
