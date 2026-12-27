import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Options } from '../components/Options'
import { Body, Bold, Button, C, ErrorText, Title } from '../components/ui'
import { dayName, t } from '../lib/language'
import type { FreeDay } from '../lib/api'
import { useSession } from '../lib/session'

/** Books a time, or moves an appointment when `move` holds its number. */
export default function Book() {
  const { call, member, people } = useSession()
  const { queue, name, move, video } = useLocalSearchParams<{ queue: string; name: string; move?: string; video?: string }>()
  const [days, setDays] = useState<FreeDay[] | null>(null)
  const [day, setDay] = useState('')
  const [time, setTime] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [way, setWay] = useState<'here' | 'video'>('here')
  const byVideo = way === 'video' && !!video && !move
  const load = useCallback(() => call<FreeDay[]>(`/queues/${queue}/slots`).then(setDays).catch((e) => setError(e.message)), [call, queue])
  useEffect(() => { void load() }, [load])
  const chosen = days?.find((d) => d.day === day) ?? days?.[0]

  async function save() {
    if (!chosen) return
    setBusy(true); setError('')
    try {
      await call(move ? `/my/appointments/${move}/move` : '/my/appointments', { queueId: Number(queue), day: chosen.day, time, ...(!move && { memberId: member, byVideo }) })
      router.back()
    } catch (e) {
      setError((e as Error).message); setBusy(false); setTime('')
      void load() // someone else may have taken it
    }
  }
  const chip = (key: string, label: string, selected: boolean, press: () => void) => (
    <Pressable key={key} accessibilityRole="radio" aria-checked={selected} onPress={press}
      style={{ minHeight: 48, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1.5, borderRadius: 4, borderColor: C.ink, backgroundColor: selected ? C.ink : C.paper }}>
      <Bold style={{ color: selected ? '#fff' : C.ink }}>{label}</Bold>
    </Pressable>
  )
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <Title>{t(name)}</Title>
        {member !== null && !move && <Bold>{t('For {name}', { name: people.find((p) => p.id === member)?.name ?? '' })}</Bold>}
        {!days && !error && <ActivityIndicator color={C.ink} />}
        {days && !chosen && <Body>{t('There are no free times in the next two weeks. You can still join the queue on the day.')}</Body>}
        {chosen && days && <>
          <Bold>{t('Day')}</Bold>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {days.map((d) => chip(d.day, dayName(d.day), d === chosen, () => { setDay(d.day); setTime('') }))}
          </ScrollView>
          <Bold>{t('Time')}</Bold>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{chosen.times.map((t) => chip(t, t, t === time, () => setTime(t)))}</View>
          {!!video && !move && <View style={{ gap: 6 }}><Bold>{t('How')}</Bold><Options options={{ here: t('At the hospital'), video: t('By video') }} value={way} onChange={setWay} /></View>}
          <Body>{byVideo ? t('Open Appointments 15 minutes before your time and press “Join by video”. You need a camera and a microphone.') : t('Check in when you arrive and you’ll go next once your time comes. If you’re more than 15 minutes late, you join the end of the line, unless you tell us in the app.')}</Body>
        </>}
        <ErrorText>{error}</ErrorText>
        {chosen && <Button onPress={save} disabled={busy || !time}>{!time ? t('Choose a time') : t(move ? 'Move to {day} at {time}' : 'Book {day} at {time}', { day: dayName(chosen.day), time })}</Button>}
        <Button kind="outline" onPress={() => router.back()}>{t('Go back')}</Button>
      </ScrollView>
    </SafeAreaView>
  )
}
