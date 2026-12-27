import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, View } from 'react-native'
import { Body, Bold, C, ErrorText } from '../components/ui'
import { comma, dayName, t } from '../lib/language'
import type { PastVisit } from '../lib/api'
import { useSession } from '../lib/session'

const NOTE: Record<string, string> = { no_show: 'Missed', cancelled: 'Left the queue' }

export default function History() {
  const { call } = useSession()
  const [visits, setVisits] = useState<PastVisit[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { call<PastVisit[]>('/my/history').then(setVisits).catch((e) => setError(e.message)) }, [call])
  if (!visits) return <View style={{ padding: 16 }}>{error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator color={C.ink} />}</View>
  return (
    <FlatList data={visits} keyExtractor={(v) => String(v.id)} contentContainerStyle={{ padding: 16, gap: 20, width: '100%', maxWidth: 560, alignSelf: 'center' }}
      ListEmptyComponent={<Body>{t('Your visits will appear here after you join a queue.')}</Body>}
      renderItem={({ item }) => (
        <View style={{ gap: 6 }}>
          <Bold>{dayName(item.day)} {item.day.slice(0, 4)}{item.person ? `${comma()}${item.person}` : ''}</Bold>
          {item.steps.map((s, i) => (
            <View key={i} style={{ borderStartWidth: 6, borderStartColor: s.color, paddingStart: 10 }}><Body>{t(s.department)}: {t(s.queue)}{NOTE[s.status] ? ` (${t(NOTE[s.status])})` : ''}</Body>{!!s.advice && <Body style={{ color: C.soft }}>{t('Advice: {text}', { text: s.advice })}</Body>}</View>
          ))}
        </View>
      )} />
  )
}
