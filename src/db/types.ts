import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { TxOf } from '../common/database/database.js'
import type * as schema from './schema.js'

/** This service's Drizzle handle: `@Inject(DB) db: Db`. */
export type Db = NodePgDatabase<typeof schema>
export type Tx = TxOf<Db>

export type ApplicationRow = typeof schema.applications.$inferSelect
export type NewApplication = typeof schema.applications.$inferInsert
export type ApplicationEventRow = typeof schema.applicationEvents.$inferSelect
export type SnapshotRow = typeof schema.vacancySnapshots.$inferSelect
export type NewSnapshot = typeof schema.vacancySnapshots.$inferInsert
export type InterviewRow = typeof schema.interviews.$inferSelect
export type NewInterview = typeof schema.interviews.$inferInsert
export type TaskRow = typeof schema.tasks.$inferSelect
export type NewTask = typeof schema.tasks.$inferInsert
export type FunnelRecordRow = typeof schema.funnelRecords.$inferSelect
export type SettingsRow = typeof schema.settings.$inferSelect
/** The settings this service reads and writes: the limits' columns are unused since D-158. */
export type StoredSettings = Omit<SettingsRow, 'dailyLimits' | 'weekdayTotal' | 'weekendTotal' | 'updatedAt'>
