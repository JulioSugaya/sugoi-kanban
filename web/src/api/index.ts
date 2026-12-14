import type { AccountResult, AccountSummary, BoardCard, ColumnId } from '../../../shared/types'
import { request } from './client'

export type { AccountResult, AccountSummary, BoardCard, ColumnId }

export interface NewTaskInput {
  calendar: string
  title: string
  due?: string
  column: ColumnId
}

export interface TaskPatch {
  title?: string
  due?: string | null
  column?: ColumnId
}

const json = (body: unknown) => JSON.stringify(body)
const seg = encodeURIComponent

export const listAccounts = () => request<AccountSummary[]>('/api/accounts')

export const removeAccount = (id: string) =>
  request<void>(`/api/accounts/${seg(id)}`, { method: 'DELETE' })

export const setAccountColor = (id: string, color: string) =>
  request<void>(`/api/accounts/${seg(id)}`, { method: 'PATCH', body: json({ color }) })

export const oauthStart = () => request<{ url: string }>('/api/oauth/start')

export const listCalendars = () => request<string[]>('/api/calendars')

export const createCalendar = (name: string) =>
  request<{ name: string; results: AccountResult[] }>('/api/calendars', {
    method: 'POST',
    body: json({ name }),
  })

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
