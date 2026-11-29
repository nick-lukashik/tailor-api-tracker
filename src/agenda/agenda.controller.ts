import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Put,
    Query,
} from '@nestjs/common'
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { AccessClaims } from '@nick-lukashik/auth'
import { Caller } from '@nick-lukashik/auth/nest'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { applicationSchema } from '../pool/pool.schemas.js'
import { PoolService } from '../pool/pool.service.js'
import {
    type CreateInterview,
    type CreateTask,
    createInterviewSchema,
    createTaskSchema,
    type FollowUp,
    type FunnelQuery,
    followUpSchema,
    funnelQuerySchema,
    funnelRecordListSchema,
    funnelRecordSchema,
    funnelSchema,
    type InterviewListQuery,
    interviewListQuerySchema,
    interviewListSchema,
    type PutFunnelRecord,
    putFunnelRecordSchema,
    settingsSchema,
    type TaskListQuery,
    type TodayQuery,
    taskListQuerySchema,
    taskListSchema,
    todayQuerySchema,
    todaySchema,
    type UpdateInterview,
    type UpdateSettings,
    type UpdateTask,
    updateInterviewSchema,
    updateSettingsSchema,
    updateTaskSchema,
} from './agenda.schemas.js'
import { AgendaService } from './agenda.service.js'
import { interviewSchema, taskSchema } from './records.schemas.js'

const uuid = (what: string) =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound(what),
    })

/** Interviews, tasks from mail, follow-ups, the funnel and the day: what the spreadsheet did besides the queue. */
@ApiTags('agenda')
@Controller()
@TailorAccess()
export class AgendaController {
    constructor(
        private readonly agenda: AgendaService,
        private readonly pool: PoolService,
    ) {}

    @Get('today')
    @ApiOperation({
        summary: 'The day: what to apply to, what to follow up, interviews today and tomorrow, open tasks',
        description:
            'Applications to apply to in the owner’s triage order (group, then priority, then fit), each group up to its daily limit after today’s applications. "No answer?" is never set by Tailor: it is a list to look at.',
    })
    @ApiOkResponse({
        standardSchema: todaySchema,
    })
    @ApiErrors(400, 401, 403)
    today(
        @Caller() caller: AccessClaims,
        @Query({
            schema: todayQuerySchema,
        })
        query: TodayQuery,
    ) {
        return this.agenda.today(caller.userId, query)
    }

    @Get('funnel')
    @ApiOperation({
        summary: 'The weekly funnel: applications, HR screens, tech interviews, tech passed, offers, with conversions',
        description:
            'Monday to Sunday in the person’s zone. A week takes the figure recorded by hand (`PUT /funnel/records`) where one was recorded, else what Tailor counted from status changes and interviews.',
    })
    @ApiOkResponse({
        standardSchema: funnelSchema,
    })
    @ApiErrors(400, 401, 403)
    funnel(
        @Caller() caller: AccessClaims,
        @Query({
            schema: funnelQuerySchema,
        })
        query: FunnelQuery,
    ) {
        return this.agenda.funnel(caller.userId, query)
    }

    @Get('funnel/records')
    @ApiOperation({
        summary: 'The funnel figures the person recorded by hand, by their first day',
    })
    @ApiOkResponse({
        standardSchema: funnelRecordListSchema,
    })
    @ApiErrors(401, 403)
    records(@Caller() caller: AccessClaims) {
        return this.agenda.records(caller.userId)
    }

    @Put('funnel/records')
    @ApiOperation({
        summary: 'Records funnel figures by hand for a week or a longer period',
        description:
            'One record per range (`from`, `to`): a second put of the same range replaces it. A week of the funnel takes a recorded figure over the counted one; a record longer than a week is shown apart.',
    })
    @ApiOkResponse({
        standardSchema: funnelRecordSchema,
    })
    @ApiErrors(400, 401, 403)
    putRecord(
        @Caller() caller: AccessClaims,
        @Body({
            schema: putFunnelRecordSchema,
        })
        body: PutFunnelRecord,
    ) {
        return this.agenda.putRecord(caller.userId, body)
    }

    @Delete('funnel/records/:id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Removes a funnel record: its weeks show what Tailor counted again',
    })
    @ApiNoContentResponse({
        description: 'Removed',
    })
    @ApiErrors(401, 403, 404)
    async deleteRecord(@Caller() caller: AccessClaims, @Param('id', uuid('Funnel record')) id: string) {
        await this.agenda.deleteRecord(caller.userId, id)
    }

    @Get('settings')
    @ApiOperation({
        summary: 'The person’s settings: zone, "no answer?" days, goals, daily limits (defaults if never set)',
    })
    @ApiOkResponse({
        standardSchema: settingsSchema,
    })
    @ApiErrors(401, 403)
    settings(@Caller() caller: AccessClaims) {
        return this.agenda.settings(caller.userId)
    }

    @Patch('settings')
    @ApiOperation({
        summary: 'Changes the settings',
    })
    @ApiOkResponse({
        standardSchema: settingsSchema,
    })
    @ApiErrors(400, 401, 403)
    updateSettings(
        @Caller() caller: AccessClaims,
        @Body({
            schema: updateSettingsSchema,
        })
        body: UpdateSettings,
    ) {
        return this.agenda.updateSettings(caller.userId, body)
    }

    @Post('applications/:id/interviews')
    @ApiOperation({
        summary: 'Adds an interview to an application',
        description:
            'The application moves on to the interview’s stage (or to `rejected` / `ghosted` with that result) if it is behind: a status change with `cause: interview`. 409 with `interviewId` when the person has one with this `externalRef`.',
    })
    @ApiCreatedResponse({
        standardSchema: interviewSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    createInterview(
        @Caller() caller: AccessClaims,
        @Param('id', uuid('Application')) id: string,
        @Body({
            schema: createInterviewSchema,
        })
        body: CreateInterview,
    ) {
        return this.agenda.createInterview(caller.userId, id, body)
    }

    @Post('applications/:id/follow-up')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'The person followed up: a `follow_up` event, and "no answer?" counts from now',
    })
    @ApiOkResponse({
        standardSchema: applicationSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    followUp(
        @Caller() caller: AccessClaims,
        @Param('id', uuid('Application')) id: string,
        @Body({
            schema: followUpSchema,
        })
        body: FollowUp,
    ) {
        return this.pool.followUp(caller.userId, id, body.note)
    }

    @Get('interviews')
    @ApiOperation({
        summary: 'Interviews by day (`from`, `to` in the person’s zone), each with its application',
    })
    @ApiOkResponse({
        standardSchema: interviewListSchema,
    })
    @ApiErrors(400, 401, 403)
    interviews(
        @Caller() caller: AccessClaims,
        @Query({
            schema: interviewListQuerySchema,
        })
        query: InterviewListQuery,
    ) {
        return this.agenda.interviews(caller.userId, query)
    }

    @Patch('interviews/:id')
    @ApiOperation({
        summary: 'Changes an interview: its time, stage, result, notes',
        description: 'A new stage or result moves the application on as adding does. 409 when `baseRevision` is stale.',
    })
    @ApiOkResponse({
        standardSchema: interviewSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    updateInterview(
        @Caller() caller: AccessClaims,
        @Param('id', uuid('Interview')) id: string,
        @Body({
            schema: updateInterviewSchema,
        })
        body: UpdateInterview,
    ) {
        return this.agenda.updateInterview(caller.userId, id, body)
    }

    @Get('tasks')
    @ApiOperation({
        summary: 'Tasks from mail (tests, video interviews, forms), the oldest mail first',
    })
    @ApiOkResponse({
        standardSchema: taskListSchema,
    })
    @ApiErrors(400, 401, 403)
    tasks(
        @Caller() caller: AccessClaims,
        @Query({
            schema: taskListQuerySchema,
        })
        query: TaskListQuery,
    ) {
        return this.agenda.tasks(caller.userId, query)
    }

    @Post('tasks')
    @ApiOperation({
        summary: 'Adds a task: of an application, or on its own with the company',
        description: '409 with `taskId` when the person has one with this `externalRef`.',
    })
    @ApiCreatedResponse({
        standardSchema: taskSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    createTask(
        @Caller() caller: AccessClaims,
        @Body({
            schema: createTaskSchema,
        })
        body: CreateTask,
    ) {
        return this.agenda.createTask(caller.userId, body)
    }

    @Patch('tasks/:id')
    @ApiOperation({
        summary: 'Changes a task (its status, what to do, its application)',
    })
    @ApiOkResponse({
        standardSchema: taskSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    updateTask(
        @Caller() caller: AccessClaims,
        @Param('id', uuid('Task')) id: string,
        @Body({
            schema: updateTaskSchema,
        })
        body: UpdateTask,
    ) {
        return this.agenda.updateTask(caller.userId, id, body)
    }
}
