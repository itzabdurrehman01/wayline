import { router } from 'expo-router'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { PersonSwitcher } from '../components/Hospital'
import { Options } from '../components/Options'
import { FamilyCards } from '../components/FamilyCards'
import { Repeats } from '../components/Repeats'
import { Medicine, Results } from '../components/Medical'
import { Body, Bold, Button, C, ErrorText, Field, Title } from '../components/ui'
import { comma, dayName, isUrdu, t } from '../lib/language'
import type { Health, HealthNote } from '../lib/api'
import { useSession } from '../lib/session'

const longDay = (day: string) => `${dayName(day, false)} ${day.slice(0, 4)}`
const localDay = (at: string) => { const d = new Date(at); return dayName(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`) }
const KINDS = { allergy: 'Allergies', condition: 'Long-term conditions', medicine: 'Medicines you take' } as const

const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={{ gap: 12 }}><Title style={{ fontSize: 22 }}>{title}</Title><View style={{ backgroundColor: C.paper, borderRadius: 10, padding: 16, gap: 14 }}>{children}</View></View>
)

export default function HealthRecord() {
  const { call, member, visit } = useSession()
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [demo, setDemo] = useState(false)
  useEffect(() => { call<{ demo: boolean }>('/config').then((c) => setDemo(c.demo)).catch(() => {}) }, [call])
  const shown = useRef(member) // a slow answer must never show one person's record as another's
  const load = useCallback(async () => {
    try {
      const next = await call<Health>(`/my/health${member ? `?member=${member}` : ''}`)
      if (shown.current === member) { setHealth(next); setError('') }
    } catch (e) { if (shown.current === member) setError((e as Error).message) }
  }, [call, member])
  useEffect(() => { shown.current = member; setHealth(null); setEditing(false) }, [member])
  useEffect(() => { void load() }, [load, visit])

  async function change(path: string, body?: object, method?: string) {
    try {
      const next = await call<Health>(`/my/health${path}`, body && { ...body, memberId: member }, method)
      if (shown.current === member) { setHealth(next); setError('') }
      return true
    } catch (e) { setError((e as Error).message); return false }
  }
  const p = health?.patient, v = health?.vitals[0]
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 26, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <PersonSwitcher />
        {demo && <Body style={{ backgroundColor: C.amber, padding: 14, borderRadius: 10 }}>{t('This is a public demo, where any visitor can play the doctor. Please add only invented details.')}</Body>}
        <ErrorText>{error}</ErrorText>
        {!health && !error && <ActivityIndicator color={C.ink} />}
        {health && p && <>
          <View style={{ gap: 12 }}>
            <Title>{p.name}</Title>
            <Body>{t('Hospital number {n}. Reception can find your file with it.', { n: p.number })}</Body>
            {editing ? <Details key={p.id} born={p.born} sex={p.sex} onCancel={() => setEditing(false)} onSave={async (d) => { if (await change('/details', d, 'PUT')) setEditing(false) }} /> : <>
              <Body>{p.born ? t('Born {day}', { day: longDay(p.born) }) : t('Date of birth not added yet')}{p.sex ? `${comma()}${t(p.sex)}` : ''}{p.bloodGroup ? `${comma()}${t('blood group {group}', { group: p.bloodGroup })}` : ''}</Body>
              <Button kind="outline" onPress={() => setEditing(true)}>{p.born ? t('Change details') : t('Add date of birth')}</Button>
            </>}
          </View>

          {health.stays.map((s) => <Card key={`stay-${s.id}`} title={t('Hospital stay, {a} to {b}', { a: dayName(s.from, false), b: dayName(s.to, false) })}>
            <Bold>{s.diagnosis}</Bold><Body>{s.treatment}</Body>
            {!!s.medicines && <View><Bold>{t('Medicines at home')}</Bold><Body>{s.medicines}</Body></View>}
            {!!s.advice && <View><Bold>{t('Advice')}</Bold><Body>{s.advice}</Body></View>}
            <Body style={{ color: C.soft }}>{t('Written by {name}', { name: s.doctor })}</Body></Card>)}
          <View style={{ gap: 8 }}><Button kind="outline" onPress={() => router.push('/scans')}>{t('X-ray and scans')}</Button><Button kind="outline" onPress={() => router.push('/letters')}>{t('Letters to other hospitals')}</Button></View>
          {health.orders.length > 0 && <Card title={t('Test results')}>{health.orders.map((o) => <Results key={o.id} order={o} day={o.today ? t('Today') : dayName(o.day)} />)}
            <Body style={{ color: C.soft }}>{t('A value outside the usual range isn’t always a problem. Ask your doctor what it means for you.')}</Body></Card>}
          <Repeats key={member ?? 0} health={health} />
          <FamilyCards key={`family-${member ?? 0}`} />
          {health.prescriptions.length > 0 && <Card title={t('Prescribed medicines')}>{health.prescriptions.map((m) => <Medicine key={m.id} item={m} day={m.today ? t('Today') : dayName(m.day)} />)}</Card>}
          {health.diagnoses.length > 0 && <Card title={t('What doctors found')}>{health.diagnoses.map((d) => <View key={d.id}><Bold>{d.diagnosis}</Bold><Body style={{ color: C.soft }}>{t(d.queue)}{comma()}{dayName(d.day)}</Body></View>)}</Card>}
          {v && <Card title={t('Latest readings')}>
            {([['Blood pressure', v.systolic && `${v.systolic}/${v.diastolic}`], ['Temperature', v.temperature && `${v.temperature} °C`], ['Pulse', v.pulse && t('{n} per min', { n: v.pulse })], ['Oxygen', v.oxygen && `${v.oxygen}%`], ['Weight', v.weight && `${v.weight} kg`]] as const)
              .filter(([, value]) => value).map(([name, value]) => <View key={name} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Body>{t(name)}</Body><Bold>{value}</Bold></View>)}
            <Body style={{ color: C.soft }}>{t('Taken {day}', { day: dayName(v.day) })}</Body>
          </Card>}

          <Notes notes={health.notes} change={change} />

          {isUrdu() && <Body style={{ color: C.soft }}>{t('What staff wrote, including medicine directions, is shown exactly as they wrote it.')}</Body>}
          <Card title={t('Who opened this record')}>
            {!health.opened.length && <Body>{t('Nobody at the hospital has opened it.')}</Body>}
            {health.opened.map((o) => <View key={o.name}><Bold>{t(o.name)}</Bold><Body style={{ color: C.soft }}>{t(o.times > 1 ? 'Last on {day}, {n} times in all' : 'Last on {day}', { day: localDay(o.at), n: o.times })}</Body></View>)}
            <Body style={{ color: C.soft }}>{t('Only staff looking after you that day can open it.')}</Body>
          </Card>
        </>}
      </ScrollView>
    </SafeAreaView>
  )
}

function Details({ born, sex, onSave, onCancel }: { born: string | null; sex: string | null; onSave: (d: { born: string | null; sex: string | null }) => void; onCancel: () => void }) {
  const [date, setDate] = useState(born ? born.split('-').reverse().join('/') : '')
  const [chosen, setChosen] = useState(sex)
  const [error, setError] = useState('')
  function save() {
    const m = date.trim().match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/)
    if (date.trim() && !m) return setError(t('Write the date as day/month/year, like 25/3/1990.'))
    onSave({ born: m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null, sex: chosen })
  }
  return (
    <View style={{ gap: 14 }}>
      <Field label={t('Date of birth (day/month/year)')} value={date} onChangeText={setDate} placeholder="25/3/1990" placeholderTextColor={C.soft} maxLength={10} autoComplete="off" />
      <View style={{ gap: 4 }}><Bold>{t('Sex')}</Bold><Options options={{ female: t('Female'), male: t('Male'), other: t('Other') }} value={chosen as 'female' | 'male' | 'other' | null} onChange={setChosen} /></View>
      <ErrorText>{error}</ErrorText>
      <Button onPress={save}>{t('Save details')}</Button><Button kind="outline" onPress={onCancel}>{t('Cancel')}</Button>
    </View>
  )
}

function Notes({ notes, change }: { notes: HealthNote[]; change: (path: string, body?: object, method?: string) => Promise<boolean> }) {
  const { member } = useSession()
  const [kind, setKind] = useState<HealthNote['kind']>('allergy')
  const [name, setName] = useState('')
  const [detail, setDetail] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  async function add() {
    setBusy(true)
    if (await change('/notes', { kind, name: name.trim(), detail: detail.trim() })) { setName(''); setDetail(''); setAdding(false) }
    setBusy(false)
  }
  return (
    <Card title={t('Tell your doctors')}>
      {(Object.keys(KINDS) as HealthNote['kind'][]).map((k) => {
        const list = notes.filter((n) => n.kind === k)
        return <View key={k} style={{ gap: 6 }}><Bold>{t(KINDS[k])}</Bold>
          {!list.length && <Body style={{ color: C.soft }}>{t('None added')}</Body>}
          {list.map((n) => <View key={n.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}><Body>{n.name}{n.detail ? `: ${n.detail.toLowerCase()}` : ''}</Body>{!n.mine && <Body style={{ color: C.soft }}>{t('Added by the hospital')}</Body>}</View>
            {n.mine && <Pressable accessibilityRole="button" accessibilityLabel={t('Remove {name}', { name: n.name })} hitSlop={8} onPress={() => change(`/notes/${n.id}${member ? `?member=${member}` : ''}`, undefined, 'DELETE')} style={{ minHeight: 44, justifyContent: 'center' }}><Bold style={{ textDecorationLine: 'underline' }}>{t('Remove')}</Bold></Pressable>}
          </View>)}
        </View>
      })}
      {adding ? <View style={{ gap: 12 }}>
        <Options options={{ allergy: t('Allergy'), condition: t('Condition'), medicine: t('Medicine') }} value={kind} onChange={setKind} />
        <Field label={t('Name')} value={name} onChangeText={setName} maxLength={80} autoComplete="off" />
        <Field label={kind === 'allergy' ? t('What happens (optional)') : t('Detail (optional)')} value={detail} onChangeText={setDetail} maxLength={160} autoComplete="off" />
        <Button disabled={busy || name.trim().length < 2} onPress={add}>{t('Save')}</Button><Button kind="outline" onPress={() => setAdding(false)}>{t('Cancel')}</Button>
      </View> : <Button kind="outline" onPress={() => setAdding(true)}>{t('Add something')}</Button>}
    </Card>
  )
}
