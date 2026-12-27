import { Button, Empty } from './primitives'
import { useEffect, useState, type ReactNode } from 'react'
import type { ApiResponse, Page, Session } from '@resolveai/shared'

export const channel = new BroadcastChannel('resolveai-session')
export class Failure extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
export async function request<T>(path: string, method = 'GET', body?: object, key?: string): Promise<T> {
  const res = await fetch('/api/v1/' + path, {
    method, credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000),
    headers: body ? { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) } : {},
    body: JSON.stringify(body)
  }).catch(() => { throw new Failure('Could not reach ResolveAI. Check your connection and try again.', 0) })
  if (res.status === 204) return undefined as T
  const json = await res.json().catch(() => null)
  if (!res.ok || !json) throw new Failure(json?.error?.message ?? 'Request failed. Please retry.', res.status)
  return json
}
export async function api<T>(path: string, method = 'GET', body?: object) {
  return (await request<ApiResponse<T>>(path, method, body))?.data
}
export function home(user: Session) {
  if (user.role === 'ADMIN') return '/app/settings'
  return user.role === 'CUSTOMER' ? '/customer' : '/app'
}
export function useResource<T>(path: string, reload = 0, pending?: (data: T) => boolean): { data?: T, error?: Failure } {
  const [result, set] = useState<{ path: string, data?: T, error?: Failure }>()
  useEffect(() => {
    let live = true
    let timer: number | undefined
    let waiting = false
    let delay = 5000
    function resume() {
      if (!waiting || document.hidden || !navigator.onLine) return
      window.clearTimeout(timer)
      void load()
    }
    async function load() {
      const polling = waiting
      waiting = false
      try {
        const data = await request<T>(path)
        if (!live) return
        set({ path, data })
        if (!pending?.(data)) return
      } catch (error) {
        if (!live) return
        if (!polling || !(error instanceof Failure) || (error.status > 0 && error.status < 500 && error.status !== 429)) {
          set({ path, error: error as Failure })
          return
        }
      }
      waiting = true
      timer = window.setTimeout(resume, delay)
      delay = Math.min(delay * 2, 10000)
    }
    void load()
    if (pending) {
      document.addEventListener('visibilitychange', resume)
      window.addEventListener('online', resume)
    }
    return () => {
      live = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
    }
  }, [path, reload, pending])
  return result?.path === path ? result : {}
}
export function Pending({ error }: { error?: Failure }) {
  return error ? <div role="alert">{error.message} <button onClick={() => location.reload()}>Retry</button></div>
    : <div className="skeleton" role="status"><span className="sr-only">Loading…</span><i /><i /><i /></div>
}
export function List<T extends { id: string }>({ path, revision = 0, render, empty }: {
  path: string, revision?: number, render: (item: T) => ReactNode, empty: string
}) {
  const [page, change] = useState(1)
  const { data, error } = useResource<Page<T>>(path + '?page=' + page, revision)
  if (!data) return <Pending error={error} />
  const { limit, total } = data.pagination
  return <>
    {data.data.length ? <ul className="rows">{data.data.map(item => <li key={item.id}>{render(item)}</li>)}</ul>
      : <Empty>{empty}</Empty>}
    {(page > 1 || page * limit < total) && <div className="actions">
      <button disabled={page === 1} onClick={() => change(page - 1)}>Previous</button>
      Page {page}
      <button disabled={page * limit >= total} onClick={() => change(page + 1)}>Next</button>
    </div>}
  </>
}
export type Fields = Record<string, string>
export function Form({ children, label, submit, reset, style = '', success }: {
  children?: ReactNode, label: string, submit: (values: Fields) => Promise<unknown>,
  reset?: boolean, style?: string, success?: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState<Failure>()
  const [done, setDone] = useState(false)
  return <form className={style} onSubmit={async e => {
    e.preventDefault()
    if (busy) return
    for (const field of e.currentTarget.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea[required],input[required]:not([type=password]):not([name=password])')) {
      if (!field.value.trim()) {
        field.setCustomValidity('Enter a value other than spaces.')
        field.reportValidity()
        field.setCustomValidity('')
        return
      }
    }
    const form = e.currentTarget
    const values = Object.fromEntries(new FormData(form)) as Fields
    fail(undefined)
    setBusy(true)
    setDone(false)
    try {
      if (values.password && new TextEncoder().encode(values.password).length > 72)
        throw new Failure('Please use a password of at most 72 UTF-8 bytes.', 400)
      await submit(values)
      if (reset) form.reset()
      setDone(true)
    } catch (err) { fail(err as Failure) } finally { setBusy(false) }
  }} onChange={() => setDone(false)}>
    {children}
    <Button type="submit" className="primary" aria-busy={busy} disabled={busy}>{busy ? 'Working…' : label}</Button>
    {done && success && <span role="status">{success}</span>}
    {error && <div role="alert">{error.message} {error.status === 401 && label !== 'Sign in' && <a href="/login">Sign in</a>}</div>}
  </form>
}



export function Field({ title, name, value, hint, ...input }: {
  title: string, name: string, value?: string, hint?: string
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return <label>{title}<input name={name} required defaultValue={value} maxLength={100} {...input} />
    {hint && <small>{hint}</small>}</label>
}
export function Password({ login = false }) {
  const [show, toggle] = useState(false)
  return <div className="password">
    <Field title="Password" name="password" type={show ? 'text' : 'password'} minLength={login ? 1 : 12}
      maxLength={72} autoComplete={login ? 'current-password' : 'new-password'}
      hint={login ? undefined : 'At least 12 characters, up to 72 UTF-8 bytes.'} />
    <button type="button" aria-label={show ? 'Hide password' : 'Show password'}
      onClick={() => toggle(!show)}>{show ? 'Hide' : 'Show'}</button>
  </div>
}
export function Copy({ value }: { value: string }) {
  const [message, set] = useState('')
  return <div className="copy">
    <input readOnly aria-label="Share link" value={value} onFocus={e => e.target.select()} />
    <button type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(value); set('Copied') }
      catch { set('Select the link and copy it manually.') }
    }}>Copy link</button>
    <small role="status">{message}</small>
  </div>
}
