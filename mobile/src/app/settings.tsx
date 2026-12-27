import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LanguagePicker, Options } from '../components/Options'
import { Body, Button, ErrorText, Field, Title } from '../components/ui'
import { t } from '../lib/language'
import { useSession } from '../lib/session'

type Saved = { language: string; texts: boolean; phone: string | null; textsOn: boolean }

export default function Settings() {
  const { call, large, setLarge } = useSession()
  const [saved, setSaved] = useState<Saved | null>(null)
  const [demo, setDemo] = useState(false)
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    call<Saved>('/my/settings').then((s) => { setSaved(s); setPhone(s.phone ?? '') }).catch((e) => setError(e.message))
    call<{ demo: boolean }>('/config').then((c) => setDemo(c.demo)).catch(() => {})
  }, [call])
  async function texts(on: boolean) {
    setBusy(true); setError('')
    try { setSaved(await call<Saved>('/my/settings', on ? { texts: true, phone: phone.trim() } : { texts: false }, 'PUT')) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 28, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <View style={{ gap: 12 }}><Title>{t('Language')}</Title><LanguagePicker always /></View>
        <View style={{ gap: 12 }}><Title>{t('Text size')}</Title><Options options={{ normal: t('Normal'), large: t('Large') }} value={large ? 'large' : 'normal'} onChange={(v) => setLarge(v === 'large')} /></View>
        {saved?.textsOn && <View style={{ gap: 12 }}>
          <Title>{t('Text messages')}</Title>
          <Body>{t('Get a text when your turn is near, when you’re called and about your appointments. Health results are never texted.')}{demo ? ` ${t('This is a demo, so no text is really sent.')}` : ''}</Body>
          {saved.texts ? <><Body>{t('Texts go to {phone}.', { phone: `\u2066${saved.phone}\u2069` })}</Body><Button kind="outline" disabled={busy} onPress={() => texts(false)}>{t('Turn off texts')}</Button></> : <>
            <Field label={t('Mobile number with country code')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="+92 300 1234567" />
            <Button disabled={busy || !phone.trim()} onPress={() => texts(true)}>{t('Turn on texts')}</Button></>}
        </View>}
        <ErrorText>{error}</ErrorText>
        <Button kind="outline" onPress={() => router.back()}>{t('Go back')}</Button>
      </ScrollView>
    </SafeAreaView>
  )
}
