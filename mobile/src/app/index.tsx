import { API_URL } from '../lib/api'
import { router } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Rate, ShareVisit } from '../components/AfterVisit'
import { Appointments } from '../components/Appointments'
import { Contact, Notice, PersonSwitcher } from '../components/Hospital'
import { TodayMedical } from '../components/Medical'
import { BillDue } from '../components/Bills'
import { StayCard } from '../components/StayCard'
import { Options } from '../components/Options'
import { Journey } from '../components/Journey'
import { Body, Bold, Button, C, ErrorText, F, Title } from '../components/ui'
import { dayName, isUrdu, place, t } from '../lib/language'
import { arrivalText, waitText, type Department, type HospitalInfo, type Step } from '../lib/api'
import { useSession } from '../lib/session'

const clock = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

export default function Home() {
  const { visit, online, alert, dismissAlert, error, refresh, signOut, member, simple, updated, waiting, undoWaiting } = useSession()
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
        {!online && <Bold accessibilityRole="alert">{updated ? t('You’re offline. This is from {time}. Your place is safe.', { time: clock(updated) }) : t('You’re offline. Your place is safe, but this may be out of date.')}</Bold>}
        {waiting.map((w) => (
          <View key={w.id} style={{ backgroundColor: C.amber, borderRadius: 14, padding: 16, gap: 8 }}>
            <Bold>{t('Waiting for a signal: {what}', { what: w.label })}</Bold><Body>{t('We’ll send it as soon as you’re connected.')}</Body>
            <Button kind="outline" onPress={() => undoWaiting(w.id)}>{t('Undo')}</Button>
          </View>
        ))}
        <ErrorText>{online ? error : ''}</ErrorText>
        <PersonSwitcher />
        {!simple && <Notice />}
        {visit === undefined && !error && <ActivityIndicator color={C.ink} />}
        <StayCard key={`stay-${member}`} />
        {visit?.active && <Active step={visit.active} />}
        {visit && (visit.active || visit.steps.some((s) => s.status === 'done')) && (
          <View style={{ gap: 14 }}>
            {!(simple && visit.active) && <><Title>{visit.active ? t('The visit') : t('Today’s visit is finished')}</Title><Journey visit={visit} /></>}
            <Advice steps={visit.steps} />
            <TodayMedical key={`medical-${member}`} />
            {!simple && (visit.active ? <ShareVisit visit={visit} /> : <Rate visit={visit} />)}
          </View>
        )}
        {visit !== undefined && <BillDue key={`bill-${member}`} />}
        {visit !== undefined && <Appointments key={member} />}
        {visit !== undefined && !visit?.active && <Join key={`join-${member}`} />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button kind="outline" onPress={() => router.push('/health')}>{t('Health record')}</Button>
          <Button kind="outline" onPress={() => router.push('/bills')}>{t('Bills')}</Button>
          <Button kind="outline" onPress={() => router.push('/ask')}>{t('Ask the hospital')}</Button>
          {!simple && <Button kind="outline" onPress={() => router.push('/prices')}>{t('What things cost')}</Button>}
          {!simple && <Button kind="outline" onPress={() => router.push('/history')}>{t('Past visits')}</Button>}
          <Button kind="outline" onPress={() => router.push('/settings')}>{`${t('Settings')} (${isUrdu() ? 'English' : 'اردو'})`}</Button>
          <Button kind="outline" onPress={signOut}>{t('Log out')}</Button>
        </View>
        <Contact />
      </ScrollView>
    </SafeAreaView>
  )
}

function Advice({ steps }: { steps: Step[] }) {
  return steps.filter((s) => s.advice).map((s) => (
    <View key={s.id} style={{ backgroundColor: C.paper, borderRadius: 14, borderStartWidth: 8, borderStartColor: s.color, padding: 16, gap: 4 }}>
      <Bold>{t('Advice from {name}', { name: s.queue })}</Bold><Body>{s.advice}</Body>
    </View>
  ))
}

function headline(step: Step): [string, string] {
  if (step.byVideo && step.status !== 'skipped') return step.status === 'waiting' ? [step.ahead === 0 ? t('You’re next') : t('You’re in line'), t('Keep this page open. The doctor will call you by video.')] : [t('The doctor is ready'), t('Open your video visit now.')]
  if (step.status === 'called') return [t('Go to {room}', { room: step.room ?? '' }), 'It’s your turn. The staff are expecting you.']
  if (step.status === 'serving') return ['You’re being seen', t(step.room ?? '')]
  if (step.status === 'skipped') return ['Your turn was skipped', 'Ask the staff to put you back in the queue.']
  if (step.early) return [t('Booked for {time}', { time: step.slot! }), 'You’re checked in. Your turn comes close to that time.']
  if (step.emergency) return [t('You’re in line'), t('The sickest people are seen first, so the order can change. Tell staff at once if you feel worse.')]
  const ahead = step.ahead === 0 ? t('You’re next') : step.ahead === 1 ? t('1 person ahead of you') : t('{n} people ahead of you', { n: step.ahead ?? 0 })
  if (step.queueStatus === 'paused') return [ahead, 'The queue is paused. You keep your place.']
  return [ahead, step.wait ? waitText(step.wait) : '']
}

function Active({ step }: { step: Step }) {
  const { later, refresh } = useSession()
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState('')
  const [title, detail] = headline(step)
  const doctor = step.status === 'waiting' ? arrivalText(step.arrival) : null
  const white = { color: '#fff' }
  async function leave() {
    try { if (await later('/my/leave', { ticketId: step.id }, t('Leave the queue for {name}', { name: t(step.queue) })) === 'waiting') setLeaving(false); else await refresh() } catch (e) { setError((e as Error).message); setLeaving(false) }
  }
  return (
    <View style={{ gap: 14 }}>
      <View accessibilityLiveRegion="polite" style={{ backgroundColor: step.color, borderRadius: 14, padding: 20, gap: 4 }}>
        <Bold style={white}>{place(step.department, step.location)}</Bold>
        <Body style={white}>{t(step.queue)}</Body>
        <Title style={{ ...white, fontFamily: F.sign, fontSize: 76, lineHeight: 88, letterSpacing: -2 }} adjustsFontSizeToFit numberOfLines={1}>{step.token}</Title>
        <Title style={white}>{title}</Title>
        <Body style={white}>{detail}</Body>
        {doctor && <Body style={white}>{doctor}</Body>}
        {step.byVideo && (step.status === 'called' || step.status === 'serving') && <Button kind="light" onPress={() => void Linking.openURL(`${API_URL}/my/video`)}>{t('Open the video visit')}</Button>}
        {step.status === 'waiting' && !step.checkedIn && (
          <View style={{ gap: 10, marginTop: 14 }}>
            <Body style={white}>{t('When you arrive, scan the poster or tell reception. You won’t be called before you check in.')}</Body>
            <Button kind="light" onPress={() => router.push('/scan')}>{t('Scan to check in')}</Button>
          </View>
        )}
      </View>
      <ErrorText>{error}</ErrorText>
      {(step.status === 'waiting' || step.status === 'skipped') && (leaving ? (
        <View style={{ gap: 10 }}>
          <Bold>{t('Leave the queue? You’ll lose token {token}.', { token: step.token })}</Bold>
          <Button onPress={leave}>{t('Leave the queue')}</Button>
          <Button kind="outline" onPress={() => setLeaving(false)}>{t('Keep my place')}</Button>
        </View>
      ) : <Button kind="outline" onPress={() => setLeaving(true)}>{t('Leave the queue')}</Button>)}
    </View>
  )
}

function Join() {
  const { call, change, online, member } = useSession()
  const [departments, setDepartments] = useState<Department[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [branches, setBranches] = useState<HospitalInfo['branches']>([])
  const [branch, setBranch] = useState<number | null>(null)
  useEffect(() => { call<HospitalInfo>('/hospital').then((h) => setBranches(h.branches)).catch(() => {}) }, [call])
  const here = branches.find((b) => b.id === branch) ?? branches[0]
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
      <Title>{t('Who would you like to see?')}</Title>
      <ErrorText>{error}</ErrorText>
      {branches.length > 1 && <View style={{ gap: 8 }}><Options options={Object.fromEntries(branches.map((b) => [b.id, t(b.name)]))} value={String(here.id)} onChange={(v) => setBranch(Number(v))} />
        {!!here.address && <Body style={{ color: C.soft }}>{here.address}</Body>}</View>}
      {!departments && !error && <ActivityIndicator color={C.ink} />}
      {departments?.filter((d) => d.selfJoin && (!here || d.branchId === here.id)).map((d) => (
        <View key={d.id} style={{ borderStartWidth: 8, borderStartColor: d.color, paddingStart: 14 }}>
          <Bold>{place(d.name, d.location)}</Bold>
          {d.queues.map((q) => {
            const closed = q.hours === 'off' ? t('Not working today') : q.hours === 'finished' ? t('Finished for today') : q.full ? t('Full for today') : q.status === 'paused' ? t('Paused') : q.status === 'closed' ? t('Closed') : null
            return (
              <View key={q.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.rule }}>
                <View style={{ flex: 1 }}>
                  <Bold>{t(q.name)}</Bold>
                  {!!q.detail && <Body>{t(q.detail)}</Body>}
                  <Body style={{ color: C.soft }}>{closed ?? t('{n} waiting. {wait}', { n: q.waiting, wait: waitText(q.wait) })}</Body>
                  {q.nextSlot && <Body style={{ color: C.soft }}>{t(q.nextSlot.today ? 'Next appointment: today at {time}' : 'Next appointment: {day} at {time}', { day: dayName(q.nextSlot.day), time: q.nextSlot.time })}</Body>}
                  {!closed && !!arrivalText(q.arrival) && <Body style={{ color: C.soft }}>{arrivalText(q.arrival)}</Body>}
                </View>
                <View style={{ gap: 8 }}>
                  <Button onPress={() => join(q.id)} disabled={busy || !!closed}>{t('Join now')}</Button>
                  {q.nextSlot && <Button kind="outline" onPress={() => router.push({ pathname: '/book', params: { queue: q.id, name: q.name, ...(q.video && { video: 'yes' }) } })}>{t('Book')}</Button>}
                </View>
              </View>
            )
          })}
        </View>
      ))}
      <Body>{t('Already at the hospital?')}</Body>
      <Button kind="outline" onPress={() => router.push('/scan')}>{t('Scan a poster to join')}</Button>
    </View>
  )
}
