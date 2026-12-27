import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { PersonSwitcher } from '../components/Hospital'
import { Medicine, Results } from '../components/Medical'
import { Body, Bold, Button, C, ErrorText, Field, Title } from '../components/ui'
import { dayName, type Health, type HealthNote } from '../lib/api'
import { useSession } from '../lib/session'

const longDay = (day: string) => `${dayName(day).slice(4)} ${day.slice(0, 4)}`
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
        {demo && <Body style={{ backgroundColor: C.amber, padding: 14, borderRadius: 10 }}>This is a public demo, where any visitor can play the doctor. Please add only invented details.</Body>}
        <ErrorText>{error}</ErrorText>
        {!health && !error && <ActivityIndicator color={C.ink} />}
        {health && p && <>
          <View style={{ gap: 12 }}>
            <Title>{p.name}</Title>
            <Body>Hospital number {p.number}. Reception can find your file with it.</Body>
            {editing ? <Details key={p.id} born={p.born} sex={p.sex} onCancel={() => setEditing(false)} onSave={async (d) => { if (await change('/details', d, 'PUT')) setEditing(false) }} /> : <>
              <Body>{p.born ? `Born ${longDay(p.born)}` : 'Date of birth not added yet'}{p.sex ? `, ${p.sex}` : ''}{p.bloodGroup ? `, blood group ${p.bloodGroup}` : ''}</Body>
              <Button kind="outline" onPress={() => setEditing(true)}>{p.born ? 'Change details' : 'Add date of birth'}</Button>
            </>}
          </View>

          {health.orders.length > 0 && <Card title="Test results">{health.orders.map((o) => <Results key={o.id} order={o} day={o.today ? 'Today' : dayName(o.day)} />)}
            <Body style={{ color: C.soft }}>A value outside the usual range isn’t always a problem. Ask your doctor what it means for you.</Body></Card>}
          {health.prescriptions.length > 0 && <Card title="Prescribed medicines">{health.prescriptions.map((m) => <Medicine key={m.id} item={m} day={m.today ? 'Today' : dayName(m.day)} />)}</Card>}
          {health.diagnoses.length > 0 && <Card title="What doctors found">{health.diagnoses.map((d) => <View key={d.id}><Bold>{d.diagnosis}</Bold><Body style={{ color: C.soft }}>{d.queue}, {dayName(d.day)}</Body></View>)}</Card>}
          {v && <Card title="Latest readings">
            {([['Blood pressure', v.systolic && `${v.systolic}/${v.diastolic}`], ['Temperature', v.temperature && `${v.temperature} °C`], ['Pulse', v.pulse && `${v.pulse} per min`], ['Oxygen', v.oxygen && `${v.oxygen}%`], ['Weight', v.weight && `${v.weight} kg`]] as const)
              .filter(([, value]) => value).map(([name, value]) => <View key={name} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Body>{name}</Body><Bold>{value}</Bold></View>)}
            <Body style={{ color: C.soft }}>Taken {dayName(v.day)}</Body>
          </Card>}

          <Notes notes={health.notes} change={change} />

          <Card title="Who opened this record">
            {!health.opened.length && <Body>Nobody at the hospital has opened it.</Body>}
            {health.opened.map((o) => <View key={o.name}><Bold>{o.name}</Bold><Body style={{ color: C.soft }}>Last on {localDay(o.at)}{o.times > 1 ? `, ${o.times} times in all` : ''}</Body></View>)}
            <Body style={{ color: C.soft }}>Only staff looking after you that day can open it.</Body>
          </Card>
        </>}
      </ScrollView>
    </SafeAreaView>
  )
}

function Choice<T extends string>({ options, value, onChange }: { options: Record<T, string>; value: T | null; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(Object.keys(options) as T[]).map((k) => (
      <Pressable key={k} accessibilityRole="radio" accessibilityState={{ checked: value === k }} onPress={() => onChange(k)}
        style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1.5, borderRadius: 10, borderColor: C.ink, backgroundColor: value === k ? C.ink : C.paper }}>
        <Bold style={{ color: value === k ? '#fff' : C.ink }}>{options[k]}</Bold></Pressable>))}</View>
  )
}

function Details({ born, sex, onSave, onCancel }: { born: string | null; sex: string | null; onSave: (d: { born: string | null; sex: string | null }) => void; onCancel: () => void }) {
  const [date, setDate] = useState(born ? born.split('-').reverse().join('/') : '')
  const [chosen, setChosen] = useState(sex)
  const [error, setError] = useState('')
  function save() {
    const m = date.trim().match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/)
    if (date.trim() && !m) return setError('Write the date as day/month/year, like 25/3/1990.')
    onSave({ born: m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null, sex: chosen })
  }
  return (
    <View style={{ gap: 14 }}>
      <Field label="Date of birth (day/month/year)" value={date} onChangeText={setDate} placeholder="25/3/1990" placeholderTextColor={C.soft} maxLength={10} autoComplete="off" />
      <View style={{ gap: 4 }}><Bold>Sex</Bold><Choice options={{ female: 'Female', male: 'Male', other: 'Other' }} value={chosen as 'female' | 'male' | 'other' | null} onChange={setChosen} /></View>
      <ErrorText>{error}</ErrorText>
      <Button onPress={save}>Save details</Button><Button kind="outline" onPress={onCancel}>Cancel</Button>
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
    <Card title="Tell your doctors">
      {(Object.keys(KINDS) as HealthNote['kind'][]).map((k) => {
        const list = notes.filter((n) => n.kind === k)
        return <View key={k} style={{ gap: 6 }}><Bold>{KINDS[k]}</Bold>
          {!list.length && <Body style={{ color: C.soft }}>None added</Body>}
          {list.map((n) => <View key={n.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}><Body>{n.name}{n.detail ? `: ${n.detail.toLowerCase()}` : ''}</Body>{!n.mine && <Body style={{ color: C.soft }}>Added by the hospital</Body>}</View>
            {n.mine && <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${n.name}`} hitSlop={8} onPress={() => change(`/notes/${n.id}${member ? `?member=${member}` : ''}`, undefined, 'DELETE')} style={{ minHeight: 44, justifyContent: 'center' }}><Bold style={{ textDecorationLine: 'underline' }}>Remove</Bold></Pressable>}
          </View>)}
        </View>
      })}
      {adding ? <View style={{ gap: 12 }}>
        <Choice options={{ allergy: 'Allergy', condition: 'Condition', medicine: 'Medicine' }} value={kind} onChange={setKind} />
        <Field label="Name" value={name} onChangeText={setName} maxLength={80} autoComplete="off" />
        <Field label={kind === 'allergy' ? 'What happens (optional)' : 'Detail (optional)'} value={detail} onChangeText={setDetail} maxLength={160} autoComplete="off" />
        <Button disabled={busy || name.trim().length < 2} onPress={add}>Save</Button><Button kind="outline" onPress={() => setAdding(false)}>Cancel</Button>
      </View> : <Button kind="outline" onPress={() => setAdding(true)}>Add something</Button>}
    </Card>
  )
}
