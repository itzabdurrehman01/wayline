import { API_URL } from '../lib/api'
import { useRef, useState } from 'react'
import { Linking, ActivityIndicator, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useBills } from '../components/Bills'
import { PersonSwitcher } from '../components/Hospital'
import { Body, Bold, Button, C, ErrorText, Title } from '../components/ui'
import { dayName, t } from '../lib/language'
import type { Bill } from '../lib/api'
import { useSession } from '../lib/session'

const WAYS = { cash: 'cash', card: 'card', online: 'online' }
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

export default function Bills() {
  const { bills, error, load, money, demo, payments } = useBills()
  const { member } = useSession()
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 24, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <PersonSwitcher />
        <ErrorText>{error}</ErrorText>
        {!bills && !error && <ActivityIndicator color={C.ink} />}
        {bills?.length === 0 && <Body>{t('No bills yet. After you see a doctor, the cost appears here.')}</Body>}
        {bills?.map((b) => <OneBill key={`${member}-${b.id}`} bill={b} money={money} demo={demo} payments={payments} reload={load} />)}
      </ScrollView>
    </SafeAreaView>
  )
}

const Line = ({ name, value, bold }: { name: string; value: string; bold?: boolean }) => {
  const T = bold ? Bold : Body
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}><T style={{ flex: 1 }}>{name}</T><T>{value}</T></View>
}

function OneBill({ bill: b, money, demo, payments, reload }: { bill: Bill; money: (c: number) => string; demo: boolean; payments: string | null; reload: () => Promise<void> }) {
  const { call } = useSession()
  const [paying, setPaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = useRef(newKey()) // the same for every retry of one payment, so it can only count once
  async function pay() {
    setBusy(true)
    try { await call(`/my/bills/${b.id}/pay`, { amount: b.due, key: key.current }); key.current = newKey(); setPaying(false); setError('') } catch (e) { setError((e as Error).message) }
    await reload()
    setBusy(false)
  }
  return (
    <View style={{ backgroundColor: C.paper, borderRadius: 14, padding: 16, gap: 12 }}>
      <Title style={{ fontSize: 22 }}>{dayName(b.day)}</Title>
      {b.charges.map((c) => <Line key={c.id} name={c.quantity > 1 ? `${t(c.name)} × ${c.quantity}` : t(c.name)} value={c.unitPrice === null ? t('Price to follow') : money(c.unitPrice * c.quantity)} />)}
      {b.discount > 0 && <Line name="Discount" value={money(-b.discount)} />}
      {b.payer && <Line name={t('{name} pays {n}%', { name: b.payer, n: b.payerPercent! })} value={money(-b.payerShare)} />}
      {b.payments.map((p) => <Line key={p.id} name={t(p.kind === 'refund' ? 'Refund by {way}' : 'Paid by {way}', { way: WAYS[p.method] })} value={p.kind === 'refund' ? money(p.amount) : money(-p.amount)} />)}
      <View style={{ borderTopWidth: 2, borderTopColor: C.ink, paddingTop: 12 }}><Line bold name={b.due < 0 ? t('The hospital owes you') : b.due ? t('Left to pay') : b.unpriced ? t('So far') : t('Paid in full')} value={money(Math.abs(b.due))} /></View>
      {b.stillHere && <Body style={{ color: C.soft }}>{t('Your visit isn’t finished, so this may change.')}</Body>}
      <ErrorText>{error}</ErrorText>
      {b.due > 0 && (payments === 'live' || payments === 'sandbox' ? <Button onPress={() => void Linking.openURL(`${API_URL}/my/bills/${b.id}`)}>{t('Pay on the website')}</Button> : !demo ? <Body>{t('Pay at the cashier.')}</Body> : paying ? <>
        <Body style={{ backgroundColor: C.amber, padding: 14, borderRadius: 10 }}>{t('This is a pretend payment for the demo. No money moves, and you won’t be asked for a card.')}</Body>
        <Button disabled={busy} onPress={pay}>{t('Pay {money} in test mode', { money: money(b.due) })}</Button><Button kind="outline" onPress={() => setPaying(false)}>{t('Not now')}</Button>
      </> : <Button onPress={() => setPaying(true)}>{t('Pay online')}</Button>)}
    </View>
  )
}
