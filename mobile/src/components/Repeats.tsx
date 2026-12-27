import { router } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { dayName, comma, t } from '../lib/language'
import type { Health, Visit } from '../lib/api'
import { useSession } from '../lib/session'
import { Body, Bold, Button, C, ErrorText, Field, Title } from './ui'

type Repeat = { id: number; prescriptionId: number; medicine: string; at: string; status: 'asked' | 'approved' | 'refused' | 'collected' | 'expired'; decidedAt: string | null; decidedBy: string | null; reply: string; queue: string }
const SAYS: Record<Repeat['status'], string> = { asked: 'Waiting for the doctor’s answer', approved: 'Approved', refused: 'Not approved', collected: 'Pharmacy token taken', expired: 'The approval has run out' }
const dayOf = (at: string) => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` }

/** Asking for a medicine again without a visit. The clinic that prescribed it decides. */
export function Repeats({ health }: { health: Health }) {
  const { call, member, visit, refresh } = useSession()
  const [repeats, setRepeats] = useState<Repeat[] | null>(null)
  const [asking, setAsking] = useState<Health['prescriptions'][number] | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => setRepeats(await call<Repeat[]>(`/my/repeats${member ? `?member=${member}` : ''}`)), [call, member])
  useEffect(() => { load().catch((e) => setError((e as Error).message)) }, [load, visit])
  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    try { await work(); setError(''); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) }
  }
  const open = (r: Repeat) => r.status === 'asked' || r.status === 'approved'
  const yearAgo = new Date(); yearAgo.setFullYear(yearAgo.getFullYear() - 1)
  // The newest time each medicine was handed over, unless it's already been asked for.
  const seen = new Set<string>()
  const again = !repeats ? [] : health.prescriptions.filter((m) => {
    const key = `${m.medicine}|${m.dose}`
    if (m.status !== 'given' || seen.has(key)) return false
    seen.add(key)
    const same = health.prescriptions.filter((x) => `${x.medicine}|${x.dose}` === key).map((x) => x.id)
    return new Date(`${m.day}T12:00`) > yearAgo && !repeats.some((r) => open(r) && same.includes(r.prescriptionId))
  })
  if (!repeats?.length && !again.length) return error ? <ErrorText>{error}</ErrorText> : null
  return (
    <View style={{ gap: 12 }}>
      <Title style={{ fontSize: 22 }}>{t('Ask for a medicine again')}</Title>
      <View style={{ backgroundColor: C.paper, borderRadius: 10, padding: 16, gap: 18 }}>
        <ErrorText>{error}</ErrorText>
        {repeats?.map((r) => <View key={r.id} style={{ gap: 6 }}><Bold>{r.medicine}</Bold>
          <Body>{t(SAYS[r.status])}{r.decidedBy ? `${comma()}${r.decidedBy}` : ''}{r.decidedAt ? `${comma()}${dayName(dayOf(r.decidedAt))}` : ''}</Body>
          {r.status === 'asked' && <Body style={{ color: C.soft }}>{t('Asked {day}. {name} decides.', { day: dayName(dayOf(r.at)), name: r.queue })}</Body>}
          {!!r.reply && <Body>{r.reply}</Body>}
          {r.status === 'approved' && (visit?.active ? <Body style={{ color: C.soft }}>{t('Finish today’s visit first, then take a pharmacy token.')}</Body>
            : <Button disabled={busy} onPress={() => run(async () => { await call<Visit>(`/my/repeats/${r.id}/collect`, {}); await refresh(); router.replace('/') })}>{t('Get a pharmacy token')}</Button>)}
          {open(r) && <Button kind="outline" disabled={busy} onPress={() => run(async () => { await call(`/my/repeats/${r.id}/cancel`, {}); await load() })}>{t('Take it back')}</Button>}</View>)}
        {asking ? <View style={{ gap: 12 }}><Bold>{t('Ask for {name} again?', { name: asking.medicine })}</Bold>
          <Body>{t('The clinic that prescribed it decides. If they approve, you take a pharmacy token and collect it. If you feel worse or something has changed, see the doctor instead.')}</Body>
          <Field label={t('Anything the doctor should know? (optional)')} value={note} onChangeText={setNote} maxLength={200} autoComplete="off" />
          <Button disabled={busy} onPress={async () => { if (await run(async () => setRepeats(await call<Repeat[]>('/my/repeats', { prescriptionId: asking.id, note, memberId: member })))) { setAsking(null); setNote('') } }}>{t('Send to the doctor')}</Button>
          <Button kind="outline" onPress={() => setAsking(null)}>{t('Not now')}</Button></View>
          : again.map((m) => <View key={m.id} style={{ gap: 6 }}><Bold>{m.medicine}</Bold><Body style={{ color: C.soft }}>{`${t('Collected')}${comma()}${dayName(m.day)}`}</Body><Button kind="outline" onPress={() => setAsking(m)}>{t('Ask for more')}</Button></View>)}
      </View>
    </View>
  )
}
