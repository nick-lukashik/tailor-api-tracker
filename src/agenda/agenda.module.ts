import { Module } from '@nestjs/common'
import { PoolModule } from '../pool/pool.module.js'
import { AgendaController } from './agenda.controller.js'
import { AgendaRepository } from './agenda.repository.js'
import { AgendaService } from './agenda.service.js'

/** Interviews, tasks, follow-ups, the funnel, the day and the sheets' import, over the pool. */
@Module({
    imports: [
        PoolModule,
    ],
    controllers: [
        AgendaController,
    ],
    providers: [
        AgendaRepository,
        AgendaService,
    ],
})
export class AgendaModule {}
