import { router } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Linking, Platform, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Options } from '../components/Options'
import { Body, Bold, Button, C, ErrorText, Field, Title } from '../components/ui'
import { API_URL } from '../lib/api'
import { dayName, t } from '../lib/language'
import { useSession } from '../lib/session'

type Privacy = {
  sharing: boolean; texts: boolean; number: string; keepYears: number | null
  choices: { id: number; kind: 'texts' | 'sharing'; given: boolean; at: string }[]
  systems: { name: string; at: string; times: number }[]
}
const day = (at: string) => { const d = new Date(at); return dayName(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`) }

/** What the hospital keeps, who may read it, a copy of it all, and the way out. */
export default function YourData() {
  const { user, member, people, call, signOut } = useSession()
  const [data, setData] = useState<Privacy | null>(null)
  const [closing, setClosing] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const guest = !!user?.email.endsWith('@demo.invalid')
  const load = useCallback(() => call<Privacy>(`/my/privacy${member ? `?member=${member}` : ''}`).then(setData).catch((e) => setError(e.message)), [call, member])
  useEffect(() => { void load() }, [load])
  async function run(work: () => Promise<void>) {
    setBusy(true); setError('')
    try { await work() } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  const share = (sharing: boolean) => run(async () => setData(await call<Privacy>('/my/privacy', { sharing, memberId: member }, 'PUT')))
  const copy = () => {
    // Opened before asking, because browsers block windows that open after a wait.
    const tab = Platform.OS === 'web' ? globalThis.open('', '_blank') : null
    return run(async () => {
      try {
        const { link } = await call<{ link: string }>('/my/privacy/copy', {})
        if (tab) tab.location.href = API_URL + link
        else await Linking.openURL(API_URL + link)
      } catch (e) { tab?.close(); throw e }
    })
  }
  const close = () => run(async () => { await call('/my/privacy/close', { password }); await signOut() })
  const who = people.find((p) => p.id === member)?.name
  const names = { texts: t('Text messages'), sharing: t('Sharing with other health systems') }
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 28, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <ErrorText>{error}</ErrorText>
        {data && <>
          <View style={{ gap: 12 }}>
            <Title>{t('Share with other clinics')}</Title>
            {member !== null && !!who && <Bold>{who}</Bold>}
            <Body>{t('Clinics and laboratories connected to this hospital can read this health record only if you allow it. You can stop at any time.')}</Body>
            <Options options={{ yes: t('Allow'), no: t('Don’t allow') }} value={data.sharing ? 'yes' : 'no'} onChange={(v) => { if (!busy) void share(v === 'yes') }} />
            {data.systems.length ? data.systems.map((s) => <Body key={s.name}>{t('{name} read it, last on {day}', { name: s.name, day: day(s.at) })}</Body>) : <Body style={{ color: C.soft }}>{t('No other system has read it.')}</Body>}
          </View>
          <View style={{ gap: 12 }}>
            <Title>{t('A copy of everything')}</Title>
            <Body>{t('See, print or download what the hospital keeps about you and your family. The link works for 10 minutes.')}</Body>
            <Button disabled={busy} onPress={copy}>{t('Open my copy')}</Button>
          </View>
          {data.choices.length > 0 && <View style={{ gap: 6 }}>
            <Title>{t('Your choices so far')}</Title>
            {data.choices.map((c) => <View key={c.id} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.rule }}>
              <Body style={{ flex: 1 }}>{names[c.kind]}: {c.given ? t('Yes') : t('No')}</Body><Body style={{ color: C.soft }}>{day(c.at)}</Body></View>)}
          </View>}
          <View style={{ gap: 12 }}>
            <Title>{t('Close your account')}</Title>
            <Body>{t('Your login, contact details, family list and coming appointments are removed. Hospitals must keep health records for some years, so the record of your care stays there without your account.')}</Body>
            {data.keepYears && <Body>{t('This hospital erases them {n} years after the last visit.', { n: data.keepYears })}</Body>}
            {!closing ? <Button kind="outline" onPress={() => setClosing(true)}>{t('Close my account')}</Button> : <>
              <Bold>{t('This can’t be undone.')}</Bold>
              {!guest && <Field label={t('Password')} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" />}
              <Button disabled={busy || (!guest && !password)} onPress={close}>{t('Close it for good')}</Button>
              <Button kind="outline" onPress={() => { setClosing(false); setPassword('') }}>{t('Keep my account')}</Button></>}
          </View>
        </>}
        <Button kind="outline" onPress={() => router.back()}>{t('Go back')}</Button>
      </ScrollView>
    </SafeAreaView>
  )
}
