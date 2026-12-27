import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { t } from '../lib/language'
import type { Health } from '../lib/api'
import { useSession } from '../lib/session'
import { Body, Bold, Button, C, Title } from './ui'

const GIVEN = { given: 'Collected', not_given: 'Not given' }

export function Medicine({ item: m, day }: { item: Health['prescriptions'][number]; day?: string }) {
  return (
    <View><Bold>{m.medicine}</Bold><Body>{[m.dose, m.howOften.toLowerCase(), m.days && `for ${m.days} days`].filter(Boolean).join(', ')}</Body>
      {!!m.note && <Body>{m.note}</Body>}
      <Body style={{ color: C.soft }}>{day ? `${day}. ` : ''}{m.status === 'ordered' ? m.today ? t('Collect it at the pharmacy') : t('Not collected') : t(GIVEN[m.status])}{m.handledNote ? `: ${m.handledNote}` : ''}</Body></View>
  )
}

export function Results({ order: o, day }: { order: Health['orders'][number]; day?: string }) {
  return (
    <View style={{ gap: 4 }}><Bold>{o.name}</Bold>
      {!o.results ? <Body style={{ color: C.soft }}>{o.today ? t('Waiting for the laboratory') : t('Not done')}</Body> : o.results.map((r) => (
        <View key={r.name} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}><Body>{r.name}</Body><Body style={{ color: C.soft, fontSize: 15 }}>{r.outside ? t('Outside the usual') : t('Usual')}: {`\u2066${r.usual}\u2069`}</Body></View>
          <View style={{ backgroundColor: r.outside ? C.amber : 'transparent', borderRadius: 6, paddingHorizontal: 8, alignSelf: 'flex-start' }}><Bold>{r.value} {r.unit}</Bold></View>
        </View>
      ))}
      {!!o.note && <Body>{o.note}</Body>}{o.corrected && <Body>{t('The laboratory corrected this result.')}</Body>}
      {day && <Body style={{ color: C.soft }}>{day}</Body>}
    </View>
  )
}

/** On the home screen: what today's doctor prescribed and ordered. */
export function TodayMedical() {
  const { call, member, visit } = useSession()
  const [health, setHealth] = useState<Health | null>(null)
  useEffect(() => {
    let current = true
    call<Health>(`/my/health${member ? `?member=${member}` : ''}`).then((h) => { if (current) setHealth(h) }).catch(() => {}) // the record screen explains problems
    return () => { current = false }
  }, [call, member, visit])
  const medicines = health?.prescriptions.filter((p) => p.today) ?? [], orders = health?.orders.filter((o) => o.today) ?? []
  if (!medicines.length && !orders.length) return null
  return (
    <View style={{ backgroundColor: C.paper, borderRadius: 14, padding: 16, gap: 14 }}>
      {orders.length > 0 && <><Title style={{ fontSize: 20 }}>{t('Your tests')}</Title>{orders.map((o) => <Results key={o.id} order={o} />)}</>}
      {medicines.length > 0 && <><Title style={{ fontSize: 20 }}>{t('Your medicines')}</Title>{medicines.map((m) => <Medicine key={m.id} item={m} />)}</>}
      <Button kind="outline" onPress={() => router.push('/health')}>{t('Open health record')}</Button>
    </View>
  )
}
