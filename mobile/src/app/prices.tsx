import { useEffect, useState } from 'react'
import { ActivityIndicator, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Body, Bold, C, ErrorText, Field, Title } from '../components/ui'
import { moneyText } from '../lib/api'
import { t } from '../lib/language'
import { useSession } from '../lib/session'

type Price = { id: number; kind: keyof typeof KINDS; name: string; price: number }
const KINDS = { consultation: 'Seeing a doctor', test: 'Tests', medicine: 'Medicines, per pack', bed: 'A bed, per night', other: 'Other' }

export default function Prices() {
  const { call } = useSession()
  const [prices, setPrices] = useState<Price[] | null>(null)
  const [setup, setSetup] = useState({ currency: 'USD', demo: false })
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    call<Price[]>('/prices').then(setPrices).catch((e) => setError((e as Error).message))
    Promise.all([call<{ currency: string }>('/currency'), call<{ demo: boolean }>('/config')]).then(([c, d]) => setSetup({ currency: c.currency, demo: d.demo })).catch(() => {})
  }, [call])
  const words = text.trim().toLowerCase()
  const groups = (Object.keys(KINDS) as Price['kind'][]).map((k) => ({ k, list: prices?.filter((p) => p.kind === k && (!words || p.name.toLowerCase().includes(words) || t(p.name).includes(text.trim()))) ?? [] })).filter((g) => g.list.length)
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 22, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <Body>{t('The price before any discount or insurance.')}</Body>
        <Field label={t('Search prices')} value={text} onChangeText={setText} autoComplete="off" />
        <ErrorText>{error}</ErrorText>
        {!prices && !error && <ActivityIndicator color={C.ink} />}
        {prices && !groups.length && <Body>{t('Nothing matches.')}</Body>}
        {groups.map(({ k, list }) => <View key={k} style={{ gap: 10 }}><Title style={{ fontSize: 22 }}>{t(KINDS[k])}</Title>
          <View style={{ backgroundColor: C.paper, borderRadius: 10, padding: 16, gap: 12 }}>{list.map((p) => <View key={`${k}${p.id}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}><Body style={{ flex: 1 }}>{t(p.name)}</Body><Bold>{moneyText(p.price, setup.currency)}</Bold></View>)}</View></View>)}
        {setup.demo && <Body style={{ color: C.soft }}>{t('These prices are invented for the demo.')}</Body>}
      </ScrollView>
    </SafeAreaView>
  )
}
