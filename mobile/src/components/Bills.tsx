import { router } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { t } from '../lib/language'
import { moneyText, type Bill } from '../lib/api'
import { useSession } from '../lib/session'
import { Body, Bold, Button, C, Title } from './ui'

/** The bills of whoever is on screen, kept fresh as the visit changes. */
export function useBills() {
  const { call, member, visit } = useSession()
  const [bills, setBills] = useState<Bill[] | null>(null)
  const [setup, setSetup] = useState({ currency: 'USD', demo: false, payments: null as string | null })
  const [error, setError] = useState('')
  const shown = useRef(member)
  const load = useCallback(async () => {
    try {
      const next = await call<Bill[]>(`/my/bills${member ? `?member=${member}` : ''}`)
      if (shown.current === member) { setBills(next); setError('') }
    } catch (e) { if (shown.current === member) setError((e as Error).message) }
  }, [call, member])
  useEffect(() => { shown.current = member; setBills(null) }, [member])
  useEffect(() => { void load() }, [load, visit])
  useEffect(() => {
    Promise.all([call<{ currency: string }>('/currency'), call<{ demo: boolean; payments: string | null }>('/config')]).then(([c, d]) => setSetup({ currency: c.currency, demo: d.demo, payments: d.payments })).catch(() => {})
  }, [call])
  return { bills, error, load, demo: setup.demo, payments: setup.payments, money: (cents: number) => moneyText(cents, setup.currency) }
}

/** On the home screen, only when there is something to pay. */
export function BillDue() {
  const { bills, money } = useBills()
  const due = bills?.reduce((sum, b) => sum + Math.max(0, b.due), 0) ?? 0
  if (!due) return null
  return (
    <View style={{ backgroundColor: C.paper, borderRadius: 14, padding: 16, gap: 10 }}>
      <Bold>{t('To pay')}</Bold><Title>{money(due)}</Title>
      {bills?.[0]?.stillHere && <Body style={{ color: C.soft }}>{t('Your visit isn’t finished, so this may change.')}</Body>}
      <Button kind="outline" onPress={() => router.push('/bills')}>{t('See the bill')}</Button>
    </View>
  )
}
