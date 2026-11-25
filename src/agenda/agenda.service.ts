import { Inject, Injectable } from '@nestjs/common'
import { DB } from '../common/database/database.js'
import { AppError, notFound } from '../common/http/app-error.js'
import { OutboxRelay } from '../common/messaging/outbox-relay.js'
import type { ApplicationRow, Db, NewInterview, NewTask, SettingsRow, SnapshotRow, Tx } from '../db/types.js'
import { companyKey } from '../pool/company-key.js'
import { PoolRepository } from '../pool/pool.repository.js'
import { PoolService, toApplication } from '../pool/pool.service.js'
import { appliedStatuses, type Fit, type Group, groups, type Status } from '../pool/statuses.js'
import { AgendaRepository, type WithApplication } from './agenda.repository.js'
import type {
    CreateInterview,
    CreateTask,
    FunnelQuery,
    InterviewListQuery,
    Settings,
    SheetsImport,
    TaskListQuery,
    TodayQuery,
    UpdateInterview,
    UpdateSettings,
    UpdateTask,
} from './agenda.schemas.js'
import { type FunnelRecord, firstDays, funnel, type Goals } from './funnel.js'
import { type InterviewResult, type InterviewStage, statusOfStage } from './kinds.js'
import { toInterview, toTask } from './records.schemas.js'
import {
    companyOf,
    interviewRef,
    interviewTimes,
    parsePeriod,
    resultOf,
    stageOf,
    taskKindOf,
    taskRef,
    taskStatusOf,
} from './sheets.js'
import { applyToday } from './today.js'
import { addDays, dayOf, isWeekend, timeOf } from './zoned.js'

const DAY_MS = 86_400_000

/**
 * The defaults are the owner's rules (sheet «Режим и правила», «Воронка»):
 * goals 8 % / 50 % / 50 %, group C at most 2 a day, D not now, 6–10 on a
 * weekend day, "no answer?" after 10 days.
 */
export const DEFAULT_SETTINGS = {
    timeZone: 'UTC',
    followUpDays: 10,
    goalAppliedToHr: 0.08,
    goalHrToTech: 0.5,
    goalTechPassed: 0.5,
    dailyLimits: {
        C: 2,
        D: 0,
    },
    weekdayTotal: null,
    weekendTotal: 10,
} satisfies Omit<SettingsRow, 'userId' | 'revision' | 'updatedAt'>

const toSettings = (row: Omit<SettingsRow, 'userId' | 'updatedAt'>): Settings => ({
    timeZone: row.timeZone,
    followUpDays: row.followUpDays,
    goals: {
        appliedToHr: row.goalAppliedToHr,
        hrToTech: row.goalHrToTech,
        techPassed: row.goalTechPassed,
    },
    dailyLimits: row.dailyLimits,
    weekdayTotal: row.weekdayTotal,
    weekendTotal: row.weekendTotal,
    revision: row.revision,
})

const goalsOf = (row: Omit<SettingsRow, 'userId' | 'updatedAt'>): Goals => ({
    appliedToHr: row.goalAppliedToHr,
    hrToTech: row.goalHrToTech,
    techPassed: row.goalTechPassed,
})

const withApplication = <T, R>(item: WithApplication<T>, map: (row: T) => R) => ({
    ...map(item.row),
    application: toApplication(item.application, item.vacancy),
})

/** Where an interview of this stage and result leaves its application. */
const statusAfter = (stage: InterviewStage, result: InterviewResult | null | undefined): Status => {
    if (result === 'rejected') return 'rejected'
    if (result === 'ghosted') return 'ghosted'
    return statusOfStage[stage]
}

/** The group the triage uses: the person's, else the one the rules gave the match. */
const groupOf = (application: ApplicationRow): Group | null =>
    (application.group as Group | null) ?? application.match?.group ?? null

type Outcomes = Record<'created' | 'updated' | 'kept' | 'total' | 'refused', number>
const outcomes = (): Outcomes => ({
    created: 0,
    updated: 0,
    kept: 0,
    total: 0,
    refused: 0,
})

/**
 * What the spreadsheet did besides the queue: interviews, tasks from mail,
 * the weekly funnel, "no answer?" and the day's list, and the import of
 * those sheets.
 */
@Injectable()
export class AgendaService {
    constructor(
        @Inject(DB) private readonly db: Db,
        private readonly repository: AgendaRepository,
        private readonly pool: PoolService,
        private readonly applications: PoolRepository,
        private readonly relay: OutboxRelay,
    ) {}

    private async settingsRow(userId: string, tx?: Tx) {
        return (
            (await this.repository.settings(userId, tx))
            ?? ({
                userId,
                ...DEFAULT_SETTINGS,
                revision: 0,
            } as Omit<SettingsRow, 'updatedAt'>)
        )
    }

    async settings(userId: string): Promise<Settings> {
        return toSettings(await this.settingsRow(userId))
    }

    async updateSettings(userId: string, patch: UpdateSettings): Promise<Settings> {
        const saved = await this.db.transaction(async tx => {
            const current = await this.settingsRow(userId, tx)
            return this.repository.putSettings(tx, {
                userId,
                timeZone: patch.timeZone ?? current.timeZone,
                followUpDays: patch.followUpDays ?? current.followUpDays,
                goalAppliedToHr: patch.goals?.appliedToHr ?? current.goalAppliedToHr,
                goalHrToTech: patch.goals?.hrToTech ?? current.goalHrToTech,
                goalTechPassed: patch.goals?.techPassed ?? current.goalTechPassed,
                dailyLimits: patch.dailyLimits ?? current.dailyLimits,
                weekdayTotal: patch.weekdayTotal === undefined ? current.weekdayTotal : patch.weekdayTotal,
                weekendTotal: patch.weekendTotal === undefined ? current.weekendTotal : patch.weekendTotal,
            })
        })
        return toSettings(saved)
    }

    async createInterview(userId: string, applicationId: string, input: CreateInterview) {
        const settings = await this.settingsRow(userId)
        const row = await this.db.transaction(async tx => {
            const application = await this.applications.lock(tx, userId, applicationId)
            if (!application) throw notFound('Application')
            const zone = input.timeZone ?? settings.timeZone
            const created = await this.repository.insertInterview(tx, {
                userId,
                applicationId,
                day: input.day,
                ...interviewTimes(input.day, zone, {
                    time: input.time,
                    endTime: input.endTime,
                }),
                timeZone: zone,
                stage: input.stage,
                result: input.result ?? null,
                issues: input.issues ?? '',
                reason: input.reason ?? '',
                next: input.next ?? '',
            })
            await this.applications.touch(tx, applicationId)
            await this.pool.advance(tx, application, statusAfter(input.stage, input.result), userId, 'interview')
            return created
        })
        this.relay.kick()
        return toInterview(row)
    }

    async updateInterview(userId: string, id: string, patch: UpdateInterview) {
        const row = await this.db.transaction(async tx => {
            const current = await this.repository.lockInterview(tx, userId, id)
            if (!current) throw notFound('Interview')
            if (patch.baseRevision !== undefined && patch.baseRevision !== current.revision)
                throw new AppError('CONFLICT', 'The interview was changed since', undefined, {
                    extra: {
                        currentRevision: current.revision,
                    },
                })
            const values: Partial<NewInterview> = {}
            if (
                patch.day !== undefined
                || patch.time !== undefined
                || patch.endTime !== undefined
                || patch.timeZone !== undefined
            ) {
                const zone = patch.timeZone ?? current.timeZone
                const on = patch.day ?? current.day
                const keep = (instant: Date | null) => (instant ? timeOf(instant, current.timeZone) : null)
                Object.assign(
                    values,
                    {
                        day: on,
                        timeZone: zone,
                    },
                    interviewTimes(on, zone, {
                        time: patch.time === undefined ? keep(current.startsAt) : patch.time,
                        endTime: patch.endTime === undefined ? keep(current.endsAt) : patch.endTime,
                    }),
                )
            }
            for (const key of [
                'stage',
                'result',
                'issues',
                'reason',
                'next',
            ] as const)
                if (patch[key] !== undefined)
                    Object.assign(values, {
                        [key]: patch[key],
                    })
            const updated = await this.repository.updateInterview(tx, id, values)
            await this.applications.touch(tx, current.applicationId)
            if (patch.stage !== undefined || patch.result !== undefined) {
                const application = await this.applications.lock(tx, userId, current.applicationId)
                if (application)
                    await this.pool.advance(
                        tx,
                        application,
                        statusAfter(updated.stage as InterviewStage, updated.result as InterviewResult | null),
                        userId,
                        'interview',
                    )
            }
            return updated
        })
        this.relay.kick()
        return toInterview(row)
    }

    async interviews(userId: string, query: InterviewListQuery) {
        const rows = await this.repository.interviews(userId, {
            fromDay: query.from,
            toDay: query.to,
            applicationId: query.applicationId,
            limit: query.limit,
        })
        return {
            items: rows.map(item => withApplication(item, toInterview)),
        }
    }

    private async ownApplication(tx: Tx, userId: string, applicationId: string | null) {
        if (!applicationId) return
        const application = await this.applications.lock(tx, userId, applicationId)
        if (!application) throw notFound('Application')
    }

    async createTask(userId: string, input: CreateTask) {
        const row = await this.db.transaction(async tx => {
            await this.ownApplication(tx, userId, input.applicationId)
            const created = await this.repository.insertTask(tx, {
                userId,
                ...input,
            })
            if (input.applicationId) await this.applications.touch(tx, input.applicationId)
            return created
        })
        return toTask(row)
    }

    async updateTask(userId: string, id: string, patch: UpdateTask) {
        const row = await this.db.transaction(async tx => {
            const current = await this.repository.lockTask(tx, userId, id)
            if (!current) throw notFound('Task')
            if (patch.baseRevision !== undefined && patch.baseRevision !== current.revision)
                throw new AppError('CONFLICT', 'The task was changed since', undefined, {
                    extra: {
                        currentRevision: current.revision,
                    },
                })
            const { baseRevision: _base, ...values } = patch
            if (values.applicationId) await this.ownApplication(tx, userId, values.applicationId)
            const applicationId = values.applicationId === undefined ? current.applicationId : values.applicationId
            const company = values.company === undefined ? current.company : values.company
            if (!applicationId && !company)
                throw new AppError('VALIDATION_FAILED', 'Name the application or the company', [
                    {
                        path: 'company',
                        message: 'required for a task of no application',
                    },
                ])
            const updated = await this.repository.updateTask(tx, id, values as Partial<NewTask>)
            if (applicationId) await this.applications.touch(tx, applicationId)
            return updated
        })
        return toTask(row)
    }

    async tasks(userId: string, query: TaskListQuery) {
        const rows = await this.repository.tasks(userId, query)
        return {
            items: rows.map(item => ({
                ...toTask(item.row),
                application: item.application ? toApplication(item.application, item.vacancy) : null,
            })),
        }
    }

    async funnel(userId: string, query: FunnelQuery, now = new Date()) {
        const settings = await this.settingsRow(userId)
        const [events, interviews, records] = await Promise.all([
            this.repository.funnelEvents(userId),
            this.repository.funnelInterviews(userId),
            this.repository.funnelRecords(userId),
        ])
        return {
            timeZone: settings.timeZone,
            ...funnel({
                events,
                interviews: interviews.map(item => ({
                    ...item,
                    stage: item.stage as InterviewStage,
                    result: item.result as InterviewResult | null,
                })),
                records: records as FunnelRecord[],
                zone: settings.timeZone,
                goals: goalsOf(settings),
                today: dayOf(now, settings.timeZone),
                from: query.from,
                to: query.to,
            }),
        }
    }

    async today(userId: string, query: TodayQuery, now = new Date()) {
        const settings = await this.settingsRow(userId)
        const zone = settings.timeZone
        const today = query.day ?? dayOf(now, zone)
        const tomorrow = addDays(today, 1)
        const [candidates, events, silent, interviews, tasks] = await Promise.all([
            this.repository.candidates(userId),
            this.repository.funnelEvents(userId),
            this.repository.silent(userId, new Date(now.getTime() - settings.followUpDays * DAY_MS), dayOf(now, zone)),
            this.repository.interviews(userId, {
                fromDay: today,
                toDay: tomorrow,
                limit: 200,
            }),
            this.repository.tasks(userId, {
                status: [
                    'todo',
                ],
                limit: 200,
            }),
        ])
        const appliedToday = Object.fromEntries(
            groups.map(group => [
                group,
                0,
            ]),
        ) as Record<Group, number>
        // Applied today as the funnel counts it: a mark undone the same day is not an application.
        const days = firstDays(events, [], zone)
        const groupOfEvent = new Map(
            events.map(event => [
                event.applicationId,
                (event.group ?? event.matchGroup) as Group | null,
            ]),
        )
        const applied = [
            ...days,
        ].filter(([, marks]) => marks.applied === today)
        for (const [applicationId] of applied) {
            const group = groupOfEvent.get(applicationId)
            if (group && group in appliedToday) appliedToday[group] += 1
        }
        const byId = new Map<
            string,
            {
                application: ApplicationRow
                vacancy: SnapshotRow | null
            }
        >(
            candidates.map(item => [
                item.application.id,
                item,
            ]),
        )
        const plan = applyToday(
            candidates.map(item => ({
                id: item.application.id,
                group: groupOf(item.application),
                priority: item.application.priority,
                fit: (item.application.match?.fit ?? null) as Fit | null,
            })),
            appliedToday,
            {
                perGroup: settings.dailyLimits,
                total: isWeekend(today) ? settings.weekendTotal : settings.weekdayTotal,
            },
            applied.length,
        )
        const shown = plan.items.slice(0, query.limit)
        const left = Object.fromEntries(
            groups.map(group => [
                group,
                plan.left[group] ?? null,
            ]),
        ) as Record<Group, number | null>
        const live = interviews.filter(item => item.row.result !== 'cancelled')
        return {
            day: today,
            timeZone: zone,
            apply: {
                items: shown.flatMap(candidate => {
                    const item = byId.get(candidate.id)
                    return item
                        ? [
                              toApplication(item.application, item.vacancy),
                          ]
                        : []
                }),
                appliedToday,
                appliedTodayTotal: applied.length,
                left,
                dayLeft: plan.dayLeft,
                overLimit: plan.overLimit,
                more: plan.items.length - shown.length,
                untriaged: plan.untriaged,
            },
            followUps: silent.map(item => {
                const activity = item.application.activityAt ?? item.application.statusChangedAt
                return {
                    ...toApplication(item.application, item.vacancy),
                    silentDays: Math.floor((now.getTime() - activity.getTime()) / DAY_MS),
                }
            }),
            interviews: {
                today: live.filter(item => item.row.day === today).map(item => withApplication(item, toInterview)),
                tomorrow: live
                    .filter(item => item.row.day === tomorrow)
                    .map(item => withApplication(item, toInterview)),
            },
            tasks: tasks.map(item => ({
                ...toTask(item.row),
                application: item.application ? toApplication(item.application, item.vacancy) : null,
            })),
        }
    }

    /**
     * The sheets «Воронка», «Собеседования» and «Почта: тесты и интервью» in
     * one transaction. An interview or a task found by its row's key is kept
     * as it is; a funnel record takes the sheet's figures again.
     */
    async importSheets(userId: string, input: SheetsImport, now = new Date()) {
        const result = await this.db.transaction(async tx => {
            await this.applications.lockKey(tx, `sheets:${userId}`)
            const known = await this.repository.settings(userId, tx)
            const current = await this.settingsRow(userId, tx)
            const zone = input.timeZone ?? current.timeZone
            if (!known || input.funnel?.goals)
                await this.repository.putSettings(tx, {
                    userId,
                    timeZone: known ? current.timeZone : zone,
                    followUpDays: current.followUpDays,
                    goalAppliedToHr: input.funnel?.goals?.appliedToHr ?? current.goalAppliedToHr,
                    goalHrToTech: input.funnel?.goals?.hrToTech ?? current.goalHrToTech,
                    goalTechPassed: input.funnel?.goals?.techPassed ?? current.goalTechPassed,
                    dailyLimits: current.dailyLimits,
                    weekdayTotal: current.weekdayTotal,
                    weekendTotal: current.weekendTotal,
                })
            const problems: {
                sheet: 'funnel' | 'interviews' | 'tasks'
                row: number | null
                problem: string
            }[] = []
            const counts = {
                funnel: outcomes(),
                interviews: outcomes(),
                tasks: outcomes(),
            }

            let year = input.year ?? Number(dayOf(now, zone).slice(0, 4))
            let lastFrom: string | undefined
            for (const row of input.funnel?.rows ?? []) {
                let period = parsePeriod(row.week, year)
                // A label of January after December rows: the next year.
                if (period && period !== 'total' && lastFrom && period.fromDay < addDays(lastFrom, -180)) {
                    year += 1
                    period = parsePeriod(row.week, year)
                }
                if (period === 'total') {
                    counts.funnel.total += 1
                    continue
                }
                if (!period) {
                    counts.funnel.refused += 1
                    problems.push({
                        sheet: 'funnel',
                        row: row.row ?? null,
                        problem: `cannot read the period "${row.week}"`,
                    })
                    continue
                }
                lastFrom = period.fromDay
                const figure = (value: number | '' | null | undefined) =>
                    value === '' || value === undefined ? null : value
                const saved = await this.repository.putRecord(tx, {
                    userId,
                    label: row.week,
                    ...period,
                    applied: figure(row.applied),
                    hr: figure(row.hr),
                    tech: figure(row.tech),
                    passed: figure(row.passed),
                    offers: figure(row.offers),
                    source: input.source,
                })
                counts.funnel[saved.created ? 'created' : 'updated'] += 1
            }

            let pool = await this.repository.withCompanies(tx, userId)
            const atCompany = (key: string | null) =>
                key
                    ? pool.filter(
                          item =>
                              companyKey(item.company) === key
                              || (!item.application.vacancyId
                                  && companyKey(companyOf(item.application.label ?? '')) === key),
                      )
                    : []
            const applied = (item: (typeof pool)[number]) =>
                (appliedStatuses as readonly string[]).includes(item.application.status)
            let applicationsCreated = 0
            let statusesMoved = 0

            for (const row of input.interviews) {
                const stage = stageOf(row.stage)
                if (!stage) {
                    counts.interviews.refused += 1
                    problems.push({
                        sheet: 'interviews',
                        row: row.row ?? null,
                        problem: `unknown stage "${row.stage}"`,
                    })
                    continue
                }
                const result = resultOf(row.result)
                if (row.result?.trim() && !result)
                    problems.push({
                        sheet: 'interviews',
                        row: row.row ?? null,
                        problem: `unknown result "${row.result}": left empty`,
                    })
                const company = companyOf(row.company)
                const key = companyKey(company)
                const ref = interviewRef(row.date, company, stage)
                if (await this.repository.interviewByRef(tx, userId, ref)) {
                    counts.interviews.kept += 1
                    continue
                }
                const found = atCompany(key)
                let application = (found.find(applied) ?? found[0])?.application
                if (!application) {
                    application = await this.applications.insert(tx, {
                        userId,
                        label: row.company,
                        status: 'applied',
                        externalRef: `sheets:company:${key ?? row.company.toLowerCase()}`.slice(0, 300),
                        imported: {
                            source: input.source,
                            ref: `interviews:${row.row ?? ref}`,
                            columns: {
                                company: row.company,
                            },
                        },
                    })
                    await this.applications.addEvents(tx, [
                        {
                            applicationId: application.id,
                            kind: 'imported',
                            to: 'applied',
                            by: userId,
                        },
                    ])
                    applicationsCreated += 1
                }
                await this.repository.insertInterview(tx, {
                    userId,
                    applicationId: application.id,
                    day: row.date,
                    ...interviewTimes(row.date, zone, {
                        time: row.time,
                        endTime: row.endTime,
                        text: row.next,
                    }),
                    timeZone: zone,
                    stage,
                    result,
                    issues: row.issues ?? '',
                    reason: row.reason ?? '',
                    next: row.next ?? '',
                    externalRef: ref,
                })
                const moved = await this.pool.advance(tx, application, statusAfter(stage, result), userId, 'interview')
                if (moved.status !== application.status) statusesMoved += 1
                await this.applications.touch(tx, application.id)
                counts.interviews.created += 1
                pool = await this.repository.withCompanies(tx, userId)
            }

            let tasksLinked = 0
            for (const row of input.tasks) {
                const status = taskStatusOf(row.status)
                if (row.status?.trim() && !status)
                    problems.push({
                        sheet: 'tasks',
                        row: row.row ?? null,
                        problem: `unknown status "${row.status}": taken as todo`,
                    })
                const company = companyOf(row.company)
                const ref = taskRef(row.date ?? null, company, row.ask)
                if (await this.repository.taskByRef(tx, userId, ref)) {
                    counts.tasks.kept += 1
                    continue
                }
                const candidates = atCompany(companyKey(company)).filter(applied)
                const application = candidates.length === 1 ? candidates[0]?.application : undefined
                const link =
                    typeof row.link === 'string' && /^https?:\/\//.test(row.link.trim()) ? row.link.trim() : null
                await this.repository.insertTask(tx, {
                    userId,
                    applicationId: application?.id ?? null,
                    company: row.company,
                    kind: taskKindOf(row.type, row.ask),
                    ask: row.ask,
                    todo: row.todo ?? '',
                    status: status ?? 'todo',
                    receivedOn: row.date ?? null,
                    link: link && link.length <= 4_000 ? link : null,
                    externalRef: ref,
                })
                if (application) {
                    tasksLinked += 1
                    await this.applications.touch(tx, application.id)
                }
                counts.tasks.created += 1
            }
            return {
                ...counts,
                applicationsCreated,
                tasksLinked,
                statusesMoved,
                problems,
            }
        })
        this.relay.kick()
        return result
    }
}
