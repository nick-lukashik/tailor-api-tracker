import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { AccessClaims } from '@nick-lukashik/auth'
import { Caller } from '@nick-lukashik/auth/nest'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import {
    type ApplicationListQuery,
    type AppliedBeforeQuery,
    applicationDetailSchema,
    applicationListQuerySchema,
    applicationListSchema,
    applicationSchema,
    appliedBeforeQuerySchema,
    appliedBeforeSchema,
    type CreateApplication,
    createApplicationSchema,
    type QueueImport,
    queueImportResultSchema,
    queueImportSchema,
    type UpdateApplication,
    updateApplicationSchema,
} from './pool.schemas.js'
import { PoolService } from './pool.service.js'

const applicationId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Application'),
    })

/** The caller's pool: their applications to vacancies of the base. */
@ApiTags('applications')
@Controller('applications')
@TailorAccess()
export class PoolController {
    constructor(private readonly pool: PoolService) {}

    @Get()
    @ApiOperation({
        summary: 'The pool with filters and paging',
        description:
            'Filters combine with AND; several comma-separated values of one filter are OR. `sort=queue` (default): group A first, then priority, then the oldest.',
    })
    @ApiOkResponse({
        standardSchema: applicationListSchema,
    })
    @ApiErrors(400, 401, 403)
    list(
        @Caller() caller: AccessClaims,
        @Query({
            schema: applicationListQuerySchema,
        })
        query: ApplicationListQuery,
    ) {
        return this.pool.list(caller.userId, query)
    }

    @Post()
    @ApiOperation({
        summary: 'Adds a vacancy of the base to the pool',
        description: '409 with `applicationId` when the vacancy is in the pool already.',
    })
    @ApiCreatedResponse({
        standardSchema: applicationSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    create(
        @Caller() caller: AccessClaims,
        @Body({
            schema: createApplicationSchema,
        })
        body: CreateApplication,
    ) {
        return this.pool.create(caller.userId, body)
    }

    @Get('applied-before')
    @ApiOperation({
        summary: 'The caller’s applications to a company that got as far as `applied`',
        description: 'By `company` as any posting writes it, or by `vacancyId` (its company).',
    })
    @ApiOkResponse({
        standardSchema: appliedBeforeSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    appliedBefore(
        @Caller() caller: AccessClaims,
        @Query({
            schema: appliedBeforeQuerySchema,
        })
        query: AppliedBeforeQuery,
    ) {
        return this.pool.appliedBefore(caller.userId, query)
    }

    @Post('imports/queue')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Rows of the owner’s queue sheet into the pool',
        description:
            'One application per row number. A second import refreshes the sheet’s columns and links what became a vacancy; status, group, priority and notes are the person’s after the first.',
    })
    @ApiOkResponse({
        standardSchema: queueImportResultSchema,
    })
    @ApiErrors(400, 401, 403, 413)
    importQueue(
        @Caller() caller: AccessClaims,
        @Body({
            schema: queueImportSchema,
        })
        body: QueueImport,
    ) {
        return this.pool.importQueue(caller.userId, body)
    }

    @Get(':id')
    @ApiOperation({
        summary: 'One application with its history and the caller’s earlier applications to the same company',
    })
    @ApiOkResponse({
        standardSchema: applicationDetailSchema,
    })
    @ApiErrors(401, 403, 404)
    detail(@Caller() caller: AccessClaims, @Param('id', applicationId()) id: string) {
        return this.pool.detail(caller.userId, id)
    }

    @Patch(':id')
    @ApiOperation({
        summary: 'Changes the status, group, priority, notes or CV variant',
        description:
            'Every change goes into the history; a new status is announced. 409 when `baseRevision` is not current.',
    })
    @ApiOkResponse({
        standardSchema: applicationSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    update(
        @Caller() caller: AccessClaims,
        @Param('id', applicationId()) id: string,
        @Body({
            schema: updateApplicationSchema,
        })
        body: UpdateApplication,
    ) {
        return this.pool.update(caller.userId, id, body)
    }
}
