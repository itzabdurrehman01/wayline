import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { dayName, t } from '../../../mobile/src/lib/language.ts'
import { useHospital } from '../ui.tsx'
import { Ask, Choice, dayOf, Empty, For, Loading, Page, Panel, Wrong, year } from './parts.tsx'
import { useMine, useMoney, useSession, useWork, type Bill } from './session.tsx'

const state = (b: Bill) => b.due < 0 ? 'The hospital owes you' : b.due ? 'Left to pay' : b.unpriced ? 'So far' : 'Paid in full'
export function Bills() {
  const { data: bills, error } = useMine<Bill[]>('/my/bills'), money = useMoney()
  const due = bills?.reduce((n, b) => n + Math.max(0, b.due), 0) ?? 0, paid = bills?.reduce((n, b) => n + b.paid, 0) ?? 0
  return (
    <Page title={t('Bills')} about={<><For />{t('Every charge is listed, so you can see what you’re paying for.')}</>} actions={<Link className="button" to="/my/prices">{t('What things cost')}</Link>}
      facts={bills?.length ? [[t('To pay'), money(due), due > 0], [t('Paid so far'), money(paid)], [t('Bills'), bills.length]] : []}>
      <Wrong>{error}</Wrong>{!bills && !error && <Loading />}
      {bills?.length === 0 && <Empty title={t('No bills yet. After you see a doctor, the cost appears here.')}><Link className="button" to="/my/prices">{t('What things cost')}</Link></Empty>}
      {!!bills?.length && <ul className="my-bills">{bills.map((b) => <li key={b.id} className={b.due > 0 ? 'due' : ''}><Link to={`/my/bills/${b.id}`}><strong>{year(b.day)}</strong><span>{b.charges.slice(0, 3).map((c) => t(c.name)).join(', ')}{b.charges.length > 3 && ` ${t('and {n} more', { n: b.charges.length - 3 })}`}</span><em>{t(state(b))}</em><b>{money(b.due ? Math.abs(b.due) : b.total)}</b>{b.due > 0 && b.paid > 0 && <i aria-hidden="true"><u style={{ width: `${b.paid / (b.paid + b.due) * 100}%` }} /></i>}</Link></li>)}</ul>}
    </Page>
  )
}

const WAYS = { cash: 'cash', card: 'card', online: 'online' }
const newKey = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
export function BillPage() {
  const id = Number(useParams().id), { call, demo, payments, person } = useSession(), money = useMoney(), hospital = useHospital()
  const { data, error, load } = useMine<Bill[]>('/my/bills')
  const [paying, setPaying] = useState(false)
  const work = useWork(), key = useRef(newKey()) // the same for every retry of one payment, so it can only count once
  const b = data?.find((x) => x.id === id)
  // Back from the payment page. The bank's answer can take a moment, so ask a few times.
  const back = useSearchParams()[0].has('paid'), [checking, setChecking] = useState(back)
  useEffect(() => {
    if (!back) return
    let gone = false
    void (async () => {
      for (let i = 0; i < 6 && !gone; i++) {
        const { paid } = await call<{ paid: boolean }>(`/my/bills/${id}/settle`, {}).catch(() => ({ paid: false }))
        if (paid) break
        await new Promise((r) => setTimeout(r, 3000))
      }
      if (!gone) { setChecking(false); void load() }
    })()
    return () => { gone = true }
  }, [back, call, id, load])
  const line = (name: string, value: string, k: string | number) => <tr key={k}><th>{name}</th><td>{value}</td></tr>
  return (
    <Page title={b?.due === 0 && !b.unpriced ? t('Receipt') : t('Bill')} actions={<><Link className="button no-print" to="/my/bills">{t('All bills')}</Link><button className="no-print" onClick={() => print()}>{t('Print or save as PDF')}</button>{b && b.due > 0 && payments && <button className="primary no-print" disabled={work.busy} onClick={() => payments !== 'pretend' ? void work.run(async () => { location.href = (await call<{ url: string }>(`/my/bills/${b.id}/checkout`, {})).url }) : setPaying(true)}>{t('Pay online')}</button>}</>}>
      <Wrong>{error || (paying ? '' : work.error)}</Wrong>{back && (checking || (b && b.due > 0)) && <p className="my-note" role="status">{t(checking ? 'Checking your payment…' : 'Your payment hasn’t arrived yet. If you paid, it appears here within a few minutes. Don’t pay again.')}</p>}{!data && !error && <Loading />}{data && !b && <Empty title={t('That bill isn’t in this person’s list.')} />}
      {b && <article className="my-paper"><header><div><strong>{hospital && t(hospital.name)}</strong><span>{hospital && t(hospital.address)}</span></div><div><strong>{person}</strong><span>{t('Bill {n}', { n: b.id })}</span><span>{year(b.day)}</span></div></header>
        <table className="my-bill"><tbody>{b.charges.map((c) => line(c.quantity > 1 ? `${t(c.name)} × ${c.quantity}` : t(c.name), c.unitPrice === null ? t('Price to follow') : money(c.unitPrice * c.quantity), c.id))}
          {b.discount > 0 && line(t('Discount'), money(-b.discount), 'discount')}{b.payer && line(t('{name} pays {n}%', { name: b.payer, n: b.payerPercent! }), money(-b.payerShare), 'payer')}
          {b.payments.map((p) => line(`${t(p.kind === 'refund' ? 'Refund by {way}' : 'Paid by {way}', { way: WAYS[p.method] })}, ${dayName(dayOf(p.at))}`, money(p.kind === 'refund' ? p.amount : -p.amount), `p${p.id}`))}</tbody>
          <tfoot>{line(t(state(b)), money(b.due ? Math.abs(b.due) : b.unpriced ? 0 : b.total), 'end')}</tfoot></table>
        {b.stillHere && <p className="muted">{t('Your visit isn’t finished, so this may change.')}</p>}{b.due > 0 && !payments && <p>{t('Pay at the cashier.')}</p>}{demo && <footer>{t('A demo bill with invented prices. No money was taken.')}</footer>}</article>}
      {paying && b && <Ask title={t('Pay {money} in test mode', { money: money(b.due) })} yes={t('Pay in test mode')} no={t('Not now')} busy={work.busy} error={work.error} onClose={() => { setPaying(false); work.setError('') }}
        onYes={async () => { const ok = await work.run(() => call(`/my/bills/${b.id}/pay`, { amount: b.due, key: key.current })); if (ok) key.current = newKey(); await load(); return ok }}><p>{t('This is a pretend payment for the demo. No money moves, and you won’t be asked for a card.')}</p></Ask>}
    </Page>
  )
}

type Price = { id: number; kind: 'consultation' | 'test' | 'bed' | 'other' | 'medicine'; name: string; price: number }
const KINDS = { consultation: 'Seeing a doctor', test: 'Tests', medicine: 'Medicines, per pack', bed: 'A bed, per night', other: 'Other' }
export function Prices() {
  const { data, error } = useMine<Price[]>('/prices', { person: false }), money = useMoney(), { demo } = useSession()
  const [q, setQ] = useState(''), [kind, setKind] = useState<Price['kind'] | 'all'>('all')
  const words = q.trim().toLowerCase()
  const kinds = (Object.keys(KINDS) as Price['kind'][]).filter((k) => data?.some((p) => p.kind === k))
  const groups = kinds.filter((k) => kind === 'all' || k === kind).map((k) => ({ k, list: data!.filter((p) => p.kind === k && (!words || p.name.toLowerCase().includes(words) || t(p.name).includes(q.trim()))) })).filter((g) => g.list.length)
  return (
    <Page title={t('What things cost')} about={t('The price before any discount or insurance.')}>
      <div className="my-filters"><label className="my-search"><span className="sr">{t('Search prices')}</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search prices')} /></label>
        {data && <Choice label={t('Show')} options={{ all: t('Everything'), ...Object.fromEntries(kinds.map((k) => [k, t(KINDS[k])])) } as Record<Price['kind'] | 'all', string>} value={kind} onChange={setKind} />}</div>
      <Wrong>{error}</Wrong>{!data && !error && <Loading />}{data && !groups.length && <Empty title={t('Nothing matches.')}><button onClick={() => { setQ(''); setKind('all') }}>{t('Show everything')}</button></Empty>}
      <div className="my-cards">{groups.map(({ k, list }) => <Panel key={k} title={t(KINDS[k])}><table className="my-bill"><tbody>{list.map((p) => <tr key={p.id}><th>{t(p.name)}</th><td>{money(p.price)}</td></tr>)}</tbody></table></Panel>)}</div>
      {demo && <p className="muted">{t('These prices are invented for the demo.')}</p>}
    </Page>
  )
}
