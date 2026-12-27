import { useEffect, useState } from 'react'
import type { Page, TicketRow, TicketStatus } from '@resolveai/shared'
import { Failure, request } from '../ui'

export const statuses: Record<TicketStatus, string> = {
  OPEN: 'Open', IN_PROGRESS: 'In progress', WAITING_CUSTOMER: 'Awaiting confirmation',
  REOPENED: 'Reopened', RESOLVED: 'Resolved'
}
export function Badge({ status }: { status: TicketStatus }) {
  return <span className={'badge ' + status}>{statuses[status]}</span>
}
export function StatusOptions() {
  return <><option value="">All statuses</option>
    {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>
}
export function When({ date }: { date: string }) {
  return <time dateTime={date}>{new Date(date).toLocaleString(undefined, {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', year: 'numeric'
  })}</time>
}
export function Reference({ row }: { row: TicketRow }) {
  return <span className="ref" title={row.id}>#{row.id.slice(0, 8).toUpperCase()}</span>
}
export function Pager({ pagination, change }: { pagination: Page<unknown>['pagination'], change: (page: number) => void }) {
  const { page, limit, total } = pagination
  return <div className="pager">
    <span aria-live="polite">{total ? (page - 1) * limit + 1 : 0}&ndash;{Math.min(page * limit,total)} of {total}</span>
    {(page > 1 || total > limit) && <>
      <button disabled={page === 1} onClick={() => change(page - 1)}>Previous</button>
      <button disabled={page * limit >= total} onClick={() => change(page + 1)}>Next</button>
    </>}
  </div>
}

// Setup lists are paged. Never silently omit memberships or assignees after the first page.
export function useOptions<T>(path: string) {
  const [items, set] = useState<T[]>()
  const [error, fail] = useState<Failure>()
  useEffect(() => {
    if (!path) return
    let live = true
    async function load() {
      const all: T[] = []
      for (let page = 1; live; page++) {
        const result = await request<Page<T>>(path + '?limit=100&page=' + page)
        all.push(...result.data)
        if (!result.data.length || all.length >= result.pagination.total) break
      }
      if (live) set(all)
    }
    load().catch(err => { if (live) fail(err) })
    return () => { live = false }
  }, [path])
  return { items, error }
}
