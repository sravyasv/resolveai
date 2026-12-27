import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { ApiResponse, AuditEntry, NoticePage, Page, Portal, Session } from '@resolveai/shared'
import { Form, Pending, api, useResource } from './ui'
import { Pager, When } from './tickets/parts'

import { Bell as BellIcon } from 'lucide-react'
import { Tabs } from './primitives'

const follow = () => true
export function Bell() {
  const [revision, set] = useState(0)
  const { pathname } = useLocation()
  useEffect(() => {
    const bump = () => set(n => n + 1)
    window.addEventListener('notices-read', bump)
    return () => window.removeEventListener('notices-read', bump)
  }, [])
  const { data, error } = useResource<NoticePage>('notifications?limit=1&unread=true', revision, follow)
  const count = data?.unreadCount
  return <Link className="bell" to="/app/notifications" aria-current={pathname === '/app/notifications' ? 'page' : undefined}
    aria-label={'Notifications' + (count === undefined ? '' : ', ' + count + ' unread')}>
    <BellIcon size={19} />{error ? '!' : !!count && <b>{count}</b>}
  </Link>
}

export const words = (v: string) => v.slice(0,1).toUpperCase() + v.slice(1).toLowerCase().replaceAll('_',' ')
export const refCode = (v: string) => v.slice(0,8).toUpperCase()
export function ServiceNotices({ items }: { items: Portal['incidents'] }) {
  return items.length ? <ul className="service-feed">{items.map((item,i) => <li key={i}>
    <div className="op-line"><b>{item.service.name} / {item.area.name}</b>
      <span className={'flag ' + item.status}>{words(item.status)}</span></div>
    <p>{item.publicNote}</p>
  </li>)}</ul> : <p>No active service notices published.</p>
}
export function CurrentService() {
  const { data, error } = useResource<ApiResponse<Portal['incidents']>>('me/service-status', 0, follow)
  return <div id="services"><div className="spread"><h3>Service updates</h3><Link to="/app/notifications">Notifications →</Link></div>
    {data ? <ServiceNotices items={data.data} /> : <Pending error={error} />}</div>
}

export function Notifications({ user }: { user: Session }) {
  const [unread, filter] = useState(false)
  const [page, set] = useState(1)
  const [revision, refresh] = useState(0)
  const { data, error } = useResource<NoticePage>('notifications?page=' + page + '&unread=' + unread, revision, follow)
  async function mark(path: string) {
    await api('notifications/' + path, 'POST', {})
    window.dispatchEvent(new Event('notices-read'))
    if (unread) set(1)
    refresh(n => n + 1)
  }
  return <div className="ops narrow">
    {user.role === 'CUSTOMER' && <Link to="/customer">← My account</Link>}
    <div className="op-title"><h1>Notifications</h1>
      {!!data?.unreadCount && <Form label="Mark all as read" submit={() => mark('read-all')} />}</div>
    <Tabs label="Notifications" items={['All updates','Unread (' + (data?.unreadCount ?? '…') + ')']}
      selected={Number(unread)} choose={i => { set(1); filter(!!i) }} />
    {!data ? <Pending error={error} /> : <>
      {!data.data.length && <p className="empty">{unread ? 'You’re caught up.' : 'No notifications yet.'}</p>}
      {data.data.map(row => <article key={row.id} className={'feed-item' + (row.readAt ? '' : ' unread')}>
        <div className="op-line"><b>{words(row.kind)}</b><small><When date={row.createdAt} /></small></div>
        <small>{row.service} / {row.area} · {row.readAt ? 'Read' : 'Unread'}</small>
        <p>{row.message}</p>
        <div className="op-line">
          {user.role === 'CUSTOMER' && <Link to={row.ticketId ? '/customer/tickets/' + row.ticketId : '/customer#services'}>
            {row.ticketId ? 'View my complaint' : 'My services'} →</Link>}
          {!row.readAt && <Form label="Mark as read" submit={() => mark(row.id + '/read')} />}
        </div>
      </article>)}
      <Pager pagination={data.pagination} change={set} />
    </>}
  </div>
}

export function Audit() {
  const [page, set] = useState(1)
  const { data, error } = useResource<Page<AuditEntry>>('audit?page=' + page)
  return <div className="ops"><div className="op-title"><h1>Audit history</h1></div>
    {!data ? <Pending error={error} /> : <div className="sheet">
      <Pager pagination={data.pagination} change={set} />
      {!data.data.length ? <p>No activity recorded.</p> : <table className="ledger"><thead><tr>
        <th>Action & details</th><th>Actor</th><th>Record</th><th>Recorded</th></tr></thead>
        <tbody>{data.data.map(row => <tr key={row.id}>
          <td><details><summary>{words(row.action)}</summary>
            <small>Request {row.requestId ?? 'Background task'}</small>
            {Object.entries(row.metadata).map(([k,v]) => <small key={k}>{k} · {String(v)}</small>)}
          </details></td>
          <td data-label="Actor">{row.actor?.displayName ?? 'System'}</td>
          <td data-label="Record">{['ticket','incident'].includes(row.targetType)
            ? <Link to={'/app/' + row.targetType + 's/' + row.targetId}>{words(row.targetType)} #{refCode(row.targetId)}</Link>
            : words(row.targetType) + ' #' + refCode(row.targetId)}</td>
          <td data-label="Recorded"><When date={row.createdAt} /></td>
        </tr>)}</tbody></table>}
    </div>}
  </div>
}
