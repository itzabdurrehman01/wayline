import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Linking, View } from 'react-native'
import { dayName, place, t } from '../lib/language'
import { API_URL, type Appointment } from '../lib/api'
import { today, useSession } from '../lib/session'
import { Body, Bold, Button, C, ErrorText, Title } from './ui'

export function Appointments() {
  const { call, refresh, kept, later, visit, member } = useSession()
  const [list, setList] = useState<Appointment[]>([])
  const [error, setError] = useState('')
  const [asking, setAsking] = useState<{ id: number; about: 'late' | 'cancel' } | null>(null)
  const [busy, setBusy] = useState(false)
  // Runs when the screen opens and whenever the server says something about this patient changed.
  useFocusEffect(useCallback(() => {
    let current = true
    kept<Appointment[]>(`appointments.${member ?? 'me'}`, `/my/appointments${member ? `?member=${member}` : ''}`, 14 * 24 * 60 * 60_000).then((a) => {
      if (!current) return
      // An old copy may have been made on another day.
      setList(a.old ? a.data.filter((x) => x.day >= today()).map((x) => ({ ...x, today: x.day === today() })) : a.data); setError('')
    }).catch((e) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [kept, visit, member]))

  async function act(a: Appointment, action: 'late' | 'cancel', minutes?: number) {
    setBusy(true)
    const label = action === 'late' ? t('{n} min late for {name}', { n: minutes!, name: t(a.queue) }) : t('Cancel {name}, {day}', { name: t(a.queue), day: dayName(a.day) })
    try { const next = await later<Appointment[]>(`/my/appointments/${a.id}/${action}`, { minutes }, label); if (next !== 'waiting') setList(next); setError(''); setAsking(null) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  /** Opening the video is how someone at home arrives. The visit itself runs in the browser, where the camera works on every phone. */
  async function join(a: Appointment) {
    setBusy(true)
    try { await call(`/my/appointments/${a.id}/join`, {}); setError(''); void refresh(); void Linking.openURL(`${API_URL}/my/video`) } catch (e) { setError((e as Error).message) }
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
              <Body>{a.byVideo ? t('By video') : place(a.department, a.location)}</Body>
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
              {a.byVideo ? <Button disabled={busy} onPress={() => void join(a)}>{t('Join by video')}</Button> : a.today && <Button onPress={() => router.push('/scan')}>{t('Scan to check in')}</Button>}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {a.today && !a.lapsed && !a.byVideo && <Button kind="outline" onPress={() => setAsking({ id: a.id, about: 'late' })}>{t('I’m running late')}</Button>}
                <Button kind="outline" onPress={() => router.push({ pathname: '/book', params: { queue: a.queueId, name: a.queue, move: a.id } })}>{t('Move')}</Button>
                <Button kind="outline" onPress={() => { void Linking.openURL(`${API_URL}/api${a.calendar}`) }}>{t('Add to calendar')}</Button>
                <Button kind="outline" onPress={() => setAsking({ id: a.id, about: 'cancel' })}>{t('Cancel')}</Button>
              </View>
            </>}
          </View>
        )
      })}
    </View>
  )
}
