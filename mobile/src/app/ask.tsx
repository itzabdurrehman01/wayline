import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Linking, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { PersonSwitcher } from '../components/Hospital'
import { Options } from '../components/Options'
import { Body, Bold, Button, C, ErrorText, Field, Title } from '../components/ui'
import type { HospitalInfo } from '../lib/api'
import { comma, dayName, t } from '../lib/language'
import { useSession } from '../lib/session'

const TOPICS = { visit: 'A visit', bill: 'A bill', results: 'Results or medicines', complaint: 'A complaint', thanks: 'Thanks', other: 'Something else' }
type Topic = keyof typeof TOPICS
type Question = { id: number; topic: Topic; text: string; at: string; answer: string | null; answeredAt: string | null; person: string | null }
const dayOf = (at: string) => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` }

/** Messages to reception, and their answers. */
export default function Ask() {
  const { call, member } = useSession()
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [setup, setSetup] = useState({ emergency: '', demo: false })
  const [topic, setTopic] = useState<Topic>('visit')
  const [text, setText] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => { try { setQuestions(await call<Question[]>('/my/questions')); setError('') } catch (e) { setError((e as Error).message) } }, [call])
  useEffect(() => {
    void load()
    const timer = setInterval(load, 30_000) // answers come from a person, so there's no hurry
    Promise.all([call<HospitalInfo>('/hospital'), call<{ demo: boolean }>('/config')]).then(([h, c]) => setSetup({ emergency: h.emergency, demo: c.demo })).catch(() => {})
    return () => clearInterval(timer)
  }, [load, call])
  async function run(work: () => Promise<Question[]>) {
    setBusy(true); setSent(false)
    try { setQuestions(await work()); setError(''); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) }
  }
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 22, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <PersonSwitcher />
        {!!setup.emergency && <View style={{ borderWidth: 1.5, borderColor: C.red, borderRadius: 10, padding: 14, gap: 10 }}><Body>{t('This isn’t for emergencies. If someone is in danger, call now.')}</Body>
          <Button kind="outline" onPress={() => Linking.openURL(`tel:${setup.emergency}`)}>{setup.emergency}</Button></View>}
        <View style={{ gap: 14 }}>
          <Title style={{ fontSize: 22 }}>{t('New message')}</Title>
          <View style={{ gap: 4 }}><Bold>{t('What is it about?')}</Bold><Options options={Object.fromEntries(Object.entries(TOPICS).map(([k, v]) => [k, t(v)])) as Record<Topic, string>} value={topic} onChange={setTopic} /></View>
          <Field label={t('Your message')} value={text} onChangeText={setText} multiline maxLength={600} autoComplete="off" style={{ minHeight: 120, textAlignVertical: 'top' }} />
          {setup.demo && <Body style={{ color: C.soft }}>{t('This is a public demo, so write only invented details.')}</Body>}
          <ErrorText>{error}</ErrorText>
          {sent && <Bold accessibilityLiveRegion="polite">{t('Sent. We’ll tell you when there’s an answer.')}</Bold>}
          <Button disabled={busy || text.trim().length < 5} onPress={async () => { if (await run(() => call<Question[]>('/my/questions', { topic, text: text.trim(), memberId: member }))) { setText(''); setSent(true) } }}>{t('Send')}</Button>
        </View>
        <View style={{ gap: 12 }}>
          <Title style={{ fontSize: 22 }}>{t('Your messages')}</Title>
          {!questions && !error && <ActivityIndicator color={C.ink} />}
          {questions?.length === 0 && <Body>{t('Nothing yet. What you ask and what we answer stays here.')}</Body>}
          {questions?.map((q) => <View key={q.id} style={{ backgroundColor: C.paper, borderRadius: 14, padding: 16, gap: 8 }}>
            <Body style={{ color: C.soft }}>{t(TOPICS[q.topic])}{comma()}{dayName(dayOf(q.at))}{q.person ? `${comma()}${q.person}` : ''}</Body><Body>{q.text}</Body>
            {q.answer ? <View style={{ borderStartWidth: 6, borderStartColor: C.brand, paddingStart: 12 }}><Bold>{t('The hospital')}{comma()}{dayName(dayOf(q.answeredAt!))}</Bold><Body>{q.answer}</Body></View>
              : <><Bold>{t('Waiting for an answer')}</Bold><Button kind="outline" disabled={busy} onPress={() => run(() => call<Question[]>(`/my/questions/${q.id}`, undefined, 'DELETE'))}>{t('Take it back')}</Button></>}
          </View>)}
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}
