import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { View } from 'react-native'
import { dayName, place, t } from '../lib/language'
import type { Appointment } from '../lib/api'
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
      <Title>{list.length === 1 ? t('Appointment') : t('Appointments')}</Title>
      <ErrorText>{error}</ErrorText>
      {list.map((a) => {
        const about = asking?.id === a.id ? asking.about : null
        return (
          <View key={a.id} style={{ backgroundColor: C.paper, borderRadius: 14, borderStartWidth: 8, borderStartColor: a.color, padding: 16, gap: 10 }}>
            <View>
              <Title>{a.today ? t('Today at {time}', { time: a.time }) : t('{day} at {time}', { day: dayName(a.day), time: a.time })}</Title>
              <Bold>{t(a.queue)}</Bold>
              <Body>{place(a.department, a.location)}</Body>
              {a.lapsed ? <Body>{t('Your time has passed. Check in when you arrive and you’ll join the end of the line.')}</Body>
                : a.lateMinutes > 0 && <Body>{t('We’ve told them you’re about {n} min late. Your turn is kept.', { n: a.lateMinutes })}</Body>}
            </View>
            {about === 'late' ? <>
              <Bold>{t('How late will you be?')}</Bold>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{[10, 20, 30].map((m) => <Button key={m} disabled={busy} onPress={() => act(a, 'late', m)}>{t('{n} min', { n: m })}</Button>)}
                <Button kind="outline" onPress={() => setAsking(null)}>{t('Go back')}</Button></View>
            </> : about === 'cancel' ? <>
              <Bold>{t('Cancel this appointment? Someone else can then take the time.')}</Bold>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button disabled={busy} onPress={() => act(a, 'cancel')}>{t('Cancel appointment')}</Button>
                <Button kind="outline" onPress={() => setAsking(null)}>{t('Keep it')}</Button></View>
            </> : <>
              {a.today && <Button onPress={() => router.push('/scan')}>{t('Scan to check in')}</Button>}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {a.today && !a.lapsed && <Button kind="outline" onPress={() => setAsking({ id: a.id, about: 'late' })}>{t('I’m running late')}</Button>}
                <Button kind="outline" onPress={() => router.push({ pathname: '/book', params: { queue: a.queueId, name: a.queue, move: a.id } })}>{t('Move')}</Button>
                <Button kind="outline" onPress={() => setAsking({ id: a.id, about: 'cancel' })}>{t('Cancel')}</Button>
              </View>
            </>}
          </View>
        )
      })}
    </View>
  )
}
