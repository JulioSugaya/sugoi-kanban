import type { AccountResult, AccountSummary, BoardCard, CalendarSummary, ColumnId } from '../../../shared/types'
import { request } from './client'

export type { AccountResult, AccountSummary, BoardCard, CalendarSummary, ColumnId }
export type Repeat = NonNullable<BoardCard['repeat']>

export interface NewTaskInput {
  calendar: string
  title: string
  description?: string
  due?: string
  column: ColumnId
  /** Account id. */
  assignee: string
  /** Needs a due date. */
  repeat?: Repeat
  /** Each step of the series (1 to 99); goes with repeat. */
  repeatEvery?: number
}

export interface TaskPatch {
  title?: string
  description?: string
  due?: string | null
  column?: ColumnId
  /** Account id; another one moves the task, which needs title, description and due as well. */
  assignee?: string
  /** null stops a repeating task. */
  repeat?: Repeat | null
  /** Each step of the series (1 to 99); goes with repeat. */
  repeatEvery?: number
}

const json = (body: unknown) => JSON.stringify(body)
const seg = encodeURIComponent

export const listAccounts = () => request<AccountSummary[]>('/api/accounts')

export const removeAccount = (id: string) =>
  request<void>(`/api/accounts/${seg(id)}`, { method: 'DELETE' })

export const setAccountColor = (id: string, color: string) =>
  request<void>(`/api/accounts/${seg(id)}`, { method: 'PATCH', body: json({ color }) })

export const oauthStart = () => request<{ url: string }>('/api/oauth/start')

export const listCalendars = () => request<CalendarSummary[]>('/api/calendars')

export const createCalendar = (name: string, color: string) =>
  request<{ name: string; results: AccountResult[] }>('/api/calendars', {
    method: 'POST',
    body: json({ name, color }),
  })

export const renameCalendar = (calendar: string, name: string) =>
  request<{ results: AccountResult[] }>(`/api/calendars?calendar=${seg(calendar)}`, { method: 'PATCH', body: json({ name }) })

export const setCalendarColor = (calendar: string, color: string) =>
  request<{ results: AccountResult[] }>(`/api/calendars?calendar=${seg(calendar)}`, { method: 'PATCH', body: json({ color }) })

/** Permanently deletes the calendar's list and tasks from every account. */
export const deleteCalendar = (calendar: string) =>
  request<{ results: AccountResult[] }>(`/api/calendars?calendar=${seg(calendar)}`, { method: 'DELETE' })

export const createTask = (input: NewTaskInput) =>
  request<{ localId: string; results: AccountResult[] }>('/api/tasks', {
    method: 'POST',
    body: json(input),
  })

export const updateTask = (localId: string, patch: TaskPatch) =>
  request<{ results: AccountResult[] }>(`/api/tasks/${seg(localId)}`, {
    method: 'PATCH',
    body: json(patch),
  })

export const deleteTask = (localId: string) =>
  request<{ results: AccountResult[] }>(`/api/tasks/${seg(localId)}`, { method: 'DELETE' })

export const getBoard = (calendar: string) =>
  request<{ cards: BoardCard[]; results: AccountResult[] }>(`/api/board?calendar=${seg(calendar)}`)

export const getMonth = (calendar: string, year: number, month: number) =>
  request<{ days: Record<string, BoardCard[]>; results: AccountResult[] }>(
    `/api/calendar/month?calendar=${seg(calendar)}&year=${year}&month=${month}`,
  )
