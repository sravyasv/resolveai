import { forwardRef, useId, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { Inbox } from 'lucide-react'

export function Button({ children, ...props }: ComponentPropsWithoutRef<'button'>) {
  return <button type="button" {...props}>{children}</button>
}
export function Hint({ label, children }: { label: string, children: ReactNode }) {
  return <span className="tip">{children}<span role="tooltip">{label}</span></span>
}
export function Tabs({ items, selected, choose, label }: {
  items: string[], selected: number, choose: (index: number) => void, label: string
}) {
  return <div className="op-tabs" role="group" aria-label={label}>
    {items.map((item,i) => <Button key={i} aria-pressed={selected === i} onClick={() => choose(i)}>{item}</Button>)}
  </div>
}
export function Metric({ label, value, children }: { label: string, value: string | number, children?: ReactNode }) {
  return <div className="metric"><span>{label}</span><b>{value}</b>{children}</div>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty"><Inbox size={22} aria-hidden="true" />{children}</div>
}
export function Panel({ children, className = '', ...props }: ComponentPropsWithoutRef<'section'>) {
  return <section className={'surface ' + className} {...props}>{children}</section>
}
export const Dialog = forwardRef<HTMLDialogElement,ComponentPropsWithoutRef<'dialog'> & { title: string, busy: boolean }>(
  function Dialog({ title, busy, children, ...props }, ref) {
    const id = useId()
    return <dialog ref={ref} aria-labelledby={id} onCancel={e => { if (busy) e.preventDefault() }} {...props}>
      <div className="op-line"><h2 id={id}>{title}</h2>
        <Button disabled={busy} onClick={e => e.currentTarget.closest('dialog')?.close()}>Cancel</Button>
      </div>{children}
    </dialog>
  })
