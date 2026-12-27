import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { View } from 'react-native'
import { dayName, type Appointment } from '../lib/api'
import { useSession } from '../lib/session'
import { Body, Bold, Button, C, ErrorText, Title } from './ui'

export function Appointments() {
  const { call, visit, member } = useSession()
  const [list, setList] = useState<Appointment[]>([])
  const [error, setError] = useState('')
  const [asking, setAsking] = useState<{ id: number; about: 'late' | 'cancel' } | null>(null)
  const [busy, setBusy] = useState(false)
  // Runs when the screen opens and whenever the server says something about this patient changed.
  useFocusEffect(useCallback(() => {
    let current = true
    call<Appointment[]>(`/my/appointments${member ? `?member=${member}` : ''}`).then((a) => { if (current) { setList(a); setError('') } }).catch((e) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [call, visit, member]))

  async function act(a: Appointment, action: 'late' | 'cancel', minutes?: number) {
    setBusy(true)
    try { setList(await call<Appointment[]>(`/my/appointments/${a.id}/${action}`, { minutes })); setError(''); setAsking(null) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  if (!list.length) return <ErrorText>{error}</ErrorText>
  return (
    <View style={{ gap: 14 }}>
      <Title>{list.length === 1 ? 'Appointment' : 'Appointments'}</Title>
      <ErrorText>{error}</ErrorText>
      {list.map((a) => {
        const about = asking?.id === a.id ? asking.about : null
        return (
          <View key={a.id} style={{ backgroundColor: C.paper, borderRadius: 14, borderLeftWidth: 8, borderLeftColor: a.color, padding: 16, gap: 10 }}>
            <View>
              <Title>{a.today ? 'Today' : dayName(a.day)} at {a.time}</Title>
              <Bold>{a.queue}</Bold>
              <Body>{a.department}, {a.location.toLowerCase()}</Body>
              {a.lapsed ? <Body>Your time has passed. Check in when you arrive and you’ll join the end of the line.</Body>
                : a.lateMinutes > 0 && <Body>We’ve told them you’re about {a.lateMinutes} min late. Your turn is kept.</Body>}
            </View>
            {about === 'late' ? <>
              <Bold>How late will you be?</Bold>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{[10, 20, 30].map((m) => <Button key={m} disabled={busy} onPress={() => act(a, 'late', m)}>{`${m} min`}</Button>)}
                <Button kind="outline" onPress={() => setAsking(null)}>Go back</Button></View>
            </> : about === 'cancel' ? <>
              <Bold>Cancel this appointment? Someone else can then take the time.</Bold>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button disabled={busy} onPress={() => act(a, 'cancel')}>Cancel appointment</Button>
                <Button kind="outline" onPress={() => setAsking(null)}>Keep it</Button></View>
            </> : <>
              {a.today && <Button onPress={() => router.push('/scan')}>Scan to check in</Button>}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {a.today && !a.lapsed && <Button kind="outline" onPress={() => setAsking({ id: a.id, about: 'late' })}>I’m running late</Button>}
                <Button kind="outline" onPress={() => router.push({ pathname: '/book', params: { queue: a.queueId, name: a.queue, move: a.id } })}>Move</Button>
                <Button kind="outline" onPress={() => setAsking({ id: a.id, about: 'cancel' })}>Cancel</Button>
              </View>
            </>}
          </View>
        )
      })}
    </View>
  )
}
