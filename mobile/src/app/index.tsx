import { router } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Rate, ShareVisit } from '../components/AfterVisit'
import { Appointments } from '../components/Appointments'
import { Contact, Notice, PersonSwitcher } from '../components/Hospital'
import { TodayMedical } from '../components/Medical'
import { BillDue } from '../components/Bills'
import { Journey } from '../components/Journey'
import { Body, Bold, Button, C, ErrorText, F, Title } from '../components/ui'
import { arrivalText, dayName, waitText, type Department, type Step } from '../lib/api'
import { useSession } from '../lib/session'

export default function Home() {
  const { visit, online, alert, dismissAlert, error, refresh, signOut, member } = useSession()
  const [refreshing, setRefreshing] = useState(false)
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      {alert && (
        <Pressable accessibilityRole="alert" onPress={dismissAlert} style={{ backgroundColor: C.amber, padding: 16 }}>
          <Bold>{alert.title}</Bold><Body>{alert.body}</Body>
        </Pressable>
      )}
      <ScrollView contentContainerStyle={{ padding: 16, gap: 24, width: '100%', maxWidth: 560, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false) }} />}>
        {!online && <Bold accessibilityRole="alert">You’re offline. Your place is safe, but this may be out of date.</Bold>}
        <ErrorText>{online ? error : ''}</ErrorText>
        <PersonSwitcher />
        <Notice />
        {visit === undefined && !error && <ActivityIndicator color={C.ink} />}
        {visit?.active && <Active step={visit.active} />}
        {visit && (visit.active || visit.steps.some((s) => s.status === 'done')) && (
          <View style={{ gap: 14 }}>
            <Title>{visit.active ? 'The visit' : 'Today’s visit is finished'}</Title>
            <Journey visit={visit} />
            <Advice steps={visit.steps} />
            <TodayMedical key={`medical-${member}`} />
            {visit.active ? <ShareVisit visit={visit} /> : <Rate visit={visit} />}
          </View>
        )}
        {visit !== undefined && <BillDue key={`bill-${member}`} />}
        {visit !== undefined && <Appointments key={member} />}
        {visit !== undefined && !visit?.active && <Join key={`join-${member}`} />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button kind="outline" onPress={() => router.push('/health')}>Health record</Button>
          <Button kind="outline" onPress={() => router.push('/bills')}>Bills</Button>
          <Button kind="outline" onPress={() => router.push('/history')}>Past visits</Button>
          <Button kind="outline" onPress={signOut}>Log out</Button>
        </View>
        <Contact />
      </ScrollView>
    </SafeAreaView>
  )
}

function Advice({ steps }: { steps: Step[] }) {
  return steps.filter((s) => s.advice).map((s) => (
    <View key={s.id} style={{ backgroundColor: C.paper, borderRadius: 14, borderLeftWidth: 8, borderLeftColor: s.color, padding: 16, gap: 4 }}>
      <Bold>Advice from {s.queue}</Bold><Body>{s.advice}</Body>
    </View>
  ))
}

function headline(step: Step): [string, string] {
  if (step.status === 'called') return [`Go to ${step.room}`, 'It’s your turn. The staff are expecting you.']
  if (step.status === 'serving') return ['You’re being seen', step.room ?? '']
  if (step.status === 'skipped') return ['Your turn was skipped', 'Ask the staff to put you back in the queue.']
  if (step.early) return [`Booked for ${step.slot}`, 'You’re checked in. Your turn comes close to that time.']
  const ahead = step.ahead === 0 ? 'You’re next' : step.ahead === 1 ? '1 person ahead of you' : `${step.ahead} people ahead of you`
  if (step.queueStatus === 'paused') return [ahead, 'The queue is paused. You keep your place.']
  return [ahead, step.wait ? waitText(step.wait) : '']
}

function Active({ step }: { step: Step }) {
  const { change } = useSession()
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState('')
  const [title, detail] = headline(step)
  const doctor = step.status === 'waiting' ? arrivalText(step.arrival) : null
  const white = { color: '#fff' }
  async function leave() {
    try { await change('/my/leave', { ticketId: step.id }) } catch (e) { setError((e as Error).message); setLeaving(false) }
  }
  return (
    <View style={{ gap: 14 }}>
      <View accessibilityLiveRegion="polite" style={{ backgroundColor: step.color, borderRadius: 14, padding: 20, gap: 4 }}>
        <Bold style={white}>{step.department}, {step.location.toLowerCase()}</Bold>
        <Body style={white}>{step.queue}</Body>
        <Title style={{ ...white, fontFamily: F.sign, fontSize: 76, lineHeight: 88, letterSpacing: -2 }} adjustsFontSizeToFit numberOfLines={1}>{step.token}</Title>
        <Title style={white}>{title}</Title>
        <Body style={white}>{detail}</Body>
        {doctor && <Body style={white}>{doctor}</Body>}
        {step.status === 'waiting' && !step.checkedIn && (
          <View style={{ gap: 10, marginTop: 14 }}>
            <Body style={white}>When you arrive, scan the poster or tell reception. You won’t be called before you check in.</Body>
            <Button kind="light" onPress={() => router.push('/scan')}>Scan to check in</Button>
          </View>
        )}
      </View>
      <ErrorText>{error}</ErrorText>
      {(step.status === 'waiting' || step.status === 'skipped') && (leaving ? (
        <View style={{ gap: 10 }}>
          <Bold>Leave the queue? You’ll lose token {step.token}.</Bold>
          <Button onPress={leave}>Leave the queue</Button>
          <Button kind="outline" onPress={() => setLeaving(false)}>Keep my place</Button>
        </View>
      ) : <Button kind="outline" onPress={() => setLeaving(true)}>Leave the queue</Button>)}
    </View>
  )
}

function Join() {
  const { call, change, online, member } = useSession()
  const [departments, setDepartments] = useState<Department[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => call<Department[]>('/departments').then((d) => { setDepartments(d); setError('') }).catch((e) => setError(e.message)), [call])
  useEffect(() => {
    void load()
    const timer = setInterval(load, 20_000)
    return () => clearInterval(timer)
  }, [load, online])

  async function join(queueId: number) {
    setBusy(true)
    try { await change('/my/join', { queueId, memberId: member }) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <View style={{ gap: 14 }}>
      <Title>Who would you like to see?</Title>
      <ErrorText>{error}</ErrorText>
      {!departments && !error && <ActivityIndicator color={C.ink} />}
      {departments?.filter((d) => d.selfJoin).map((d) => (
        <View key={d.id} style={{ borderLeftWidth: 8, borderLeftColor: d.color, paddingLeft: 14 }}>
          <Bold>{d.name}, {d.location.toLowerCase()}</Bold>
          {d.queues.map((q) => {
            const closed = q.hours === 'off' ? 'Not working today' : q.hours === 'finished' ? 'Finished for today' : q.full ? 'Full for today' : q.status === 'paused' ? 'Paused' : q.status === 'closed' ? 'Closed' : null
            return (
              <View key={q.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.rule }}>
                <View style={{ flex: 1 }}>
                  <Bold>{q.name}</Bold>
                  {!!q.detail && <Body>{q.detail}</Body>}
                  <Body style={{ color: C.soft }}>{closed ?? `${q.waiting} waiting. ${waitText(q.wait)}`}</Body>
                  {q.nextSlot && <Body style={{ color: C.soft }}>Next appointment: {q.nextSlot.today ? 'today' : dayName(q.nextSlot.day)} at {q.nextSlot.time}</Body>}
                  {!closed && !!arrivalText(q.arrival) && <Body style={{ color: C.soft }}>{arrivalText(q.arrival)}</Body>}
                </View>
                <View style={{ gap: 8 }}>
                  <Button onPress={() => join(q.id)} disabled={busy || !!closed}>Join now</Button>
                  {q.nextSlot && <Button kind="outline" onPress={() => router.push({ pathname: '/book', params: { queue: q.id, name: q.name } })}>Book</Button>}
                </View>
              </View>
            )
          })}
        </View>
      ))}
      <Body>Already at the hospital?</Body>
      <Button kind="outline" onPress={() => router.push('/scan')}>Scan a poster to join</Button>
    </View>
  )
}
