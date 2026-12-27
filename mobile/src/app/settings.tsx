import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LanguagePicker, Options } from '../components/Options'
import { Body, Button, ErrorText, Field, Title } from '../components/ui'
import { t } from '../lib/language'
import { useSession } from '../lib/session'

type Saved = { language: string; texts: boolean; phone: string | null; textsOn: boolean; confirming?: string }

export default function Settings() {
  const { call, large, setLarge, simple, setSimple } = useSession()
  const [saved, setSaved] = useState<Saved | null>(null)
  const [demo, setDemo] = useState(false)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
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
  async function confirm() {
    setBusy(true); setError('')
    try { setSaved(await call<Saved>('/my/settings/confirm', { code: code.trim() })); setCode('') } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  const shown = (number: string) => `\u2066${number}\u2069` // keeps a number's plus sign in front in Urdu
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 28, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <View style={{ gap: 12 }}><Title>{t('Language')}</Title><LanguagePicker always /></View>
        <View style={{ gap: 12 }}><Title>{t('Text size')}</Title><Options options={{ normal: t('Normal'), large: t('Large') }} value={large ? 'large' : 'normal'} onChange={(v) => setLarge(v === 'large')} /></View>
        <View style={{ gap: 12 }}><Title>{t('Home screen')}</Title><Options options={{ all: t('Everything'), simple: t('Only what I need now') }} value={simple ? 'simple' : 'all'} onChange={(v) => setSimple(v === 'simple')} /></View>
        {saved?.textsOn && <View style={{ gap: 12 }}>
          <Title>{t('Text messages')}</Title>
          <Body>{t('Get a text when your turn is near, when you’re called and about your appointments. Health results are never texted.')}{demo ? ` ${t('This is a demo, so no text is really sent.')}` : ''}</Body>
          {saved.texts ? <><Body>{t('Texts go to {phone}.', { phone: shown(saved.phone!) })}</Body><Button kind="outline" disabled={busy} onPress={() => texts(false)}>{t('Turn off texts')}</Button></> : saved.confirming ? <>
            <Body>{t('We sent a code to {phone}. Enter it to turn on texts.', { phone: shown(saved.confirming) })}</Body>
            <Field label={t('6-digit code')} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} />
            <Button disabled={busy || code.trim().length < 6} onPress={confirm}>{t('Confirm number')}</Button>
            <Button kind="outline" onPress={() => { setCode(''); setError(''); setSaved({ ...saved, confirming: undefined }) }}>{t('Use another number')}</Button></> : <>
            <Field label={t('Mobile number with country code')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="+92 300 1234567" />
            <Button disabled={busy || !phone.trim()} onPress={() => texts(true)}>{t('Turn on texts')}</Button></>}
        </View>}
        <View style={{ gap: 12 }}><Title>{t('Your data')}</Title><Body>{t('Choose who can read your health record, take a copy, or close your account.')}</Body>
          <Button kind="outline" onPress={() => router.push('/privacy')}>{t('Open')}</Button></View>
        <ErrorText>{error}</ErrorText>
        <Button kind="outline" onPress={() => router.back()}>{t('Go back')}</Button>
      </ScrollView>
    </SafeAreaView>
  )
}
