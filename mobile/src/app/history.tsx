import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, View } from 'react-native'
import { Body, Bold, C, ErrorText } from '../components/ui'
import type { PastVisit } from '../lib/api'
import { useSession } from '../lib/session'

const NOTE: Record<string, string> = { no_show: ' (missed)', cancelled: ' (left the queue)' }

export default function History() {
  const { call } = useSession()
  const [visits, setVisits] = useState<PastVisit[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { call<PastVisit[]>('/my/history').then(setVisits).catch((e) => setError(e.message)) }, [call])
  if (!visits) return <View style={{ padding: 16 }}>{error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator color={C.ink} />}</View>
  return (
    <FlatList data={visits} keyExtractor={(v) => String(v.id)} contentContainerStyle={{ padding: 16, gap: 20, width: '100%', maxWidth: 560, alignSelf: 'center' }}
      ListEmptyComponent={<Body>Your visits will appear here after you join a queue.</Body>}
      renderItem={({ item }) => (
        <View style={{ gap: 6 }}>
          <Bold>{new Date(`${item.day}T12:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}{item.person ? `, ${item.person}` : ''}</Bold>
          {item.steps.map((s, i) => (
            <View key={i} style={{ borderLeftWidth: 6, borderLeftColor: s.color, paddingLeft: 10 }}><Body>{s.department}: {s.queue}{NOTE[s.status]}</Body>{!!s.advice && <Body style={{ color: C.soft }}>Advice: {s.advice}</Body>}</View>
          ))}
        </View>
      )} />
  )
}
