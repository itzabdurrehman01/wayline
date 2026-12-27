import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Linking, Platform, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LanguagePicker } from '../components/Options'
import { Body, Button, C, ErrorText, F, Field, Title } from '../components/ui'
import { t } from '../lib/language'
import { request } from '../lib/api'
import { useSession } from '../lib/session'

type Mode = 'login' | 'new' | 'forgot' | 'reset'
const ACTION: Record<Mode, string> = { login: 'Log in', new: 'Create account', forgot: 'Send code', reset: 'Set new password' }

export default function Login() {
  const { signIn } = useSession()
  const [mode, setMode] = useState<Mode>('login')
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', code: '' })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [demo, setDemo] = useState(false)
  // On the website, the patient portal offers every way to log in.
  const [portal, setPortal] = useState(false)
  useEffect(() => { request<{ demo: boolean; clerk: string | null }>(null, '/config').then((c) => { setDemo(c.demo); setPortal(!!c.clerk && Platform.OS === 'web') }).catch(() => {}) }, [])
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }))
  function go(next: Mode, message = '') {
    setMode(next); setError(''); setNotice(message); setForm((f) => ({ ...f, password: '', code: '' }))
  }

  async function submit() {
    const { name, email, phone, password, code } = form
    setBusy(true); setError('')
    try {
      if (mode === 'login') return await signIn('/auth/login', { email, password })
      if (mode === 'new') return await signIn('/auth/register', { name, email, phone, password })
      if (mode === 'forgot') {
        await request(null, '/auth/forgot', { email })
        go('reset', t('If {email} has an account, a code is on its way. It works for 15 minutes.', { email: email.trim() }))
      } else {
        await request(null, '/auth/reset', { email, code, password })
        go('login', t('Password changed. Log in with your new one.'))
      }
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  async function tryDemo() {
    setBusy(true); setError('')
    try { await signIn('/auth/demo', { role: 'patient' }) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  if (demo) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.paper }}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' }}>
        <Title style={{ fontSize: 40, lineHeight: 46, fontFamily: F.sign }}>Wayline</Title>
        <LanguagePicker />
        <Body>{t('Join the queue from anywhere. We’ll tell you when to go in, and where to go next.')}</Body>
        <Body>{t('This is a public demo. You’ll be an invented patient, and no details are needed.')}</Body>
        <ErrorText>{error}</ErrorText>
        <Button onPress={tryDemo} disabled={busy}>{t('Start as a patient')}</Button>
      </View>
    </SafeAreaView>
  )
  const resetting = mode === 'forgot' || mode === 'reset'
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.paper }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center' }}>
          <View accessible={false} style={{ flexDirection: 'row', height: 10, marginBottom: 8 }}>
            {['#1D5FC4', '#B3246B', '#1A7A4C'].map((c) => <View key={c} style={{ flex: 1, backgroundColor: c }} />)}
          </View>
          <Title style={{ fontSize: resetting ? 30 : 40, lineHeight: resetting ? 36 : 46 }}>{resetting ? t('Set a new password') : 'Wayline'}</Title>
          <LanguagePicker />
          <Body accessibilityLiveRegion="polite">{notice || (resetting ? t('Enter your email and we’ll send you a code.') : t('Join the queue from anywhere. We’ll tell you when to go in, and where to go next.'))}</Body>
          {mode === 'new' && <Field label={t('Your name')} value={form.name} onChangeText={set('name')} autoComplete="name" />}
          {mode !== 'reset' && <Field label={t('Email')} value={form.email} onChangeText={set('email')} autoComplete="email" keyboardType="email-address" autoCapitalize="none" />}
          {mode === 'new' && <Field label={t('Phone (optional)')} value={form.phone} onChangeText={set('phone')} autoComplete="tel" keyboardType="phone-pad" />}
          {mode === 'reset' && <Field label={t('8-digit code')} value={form.code} onChangeText={set('code')} autoComplete="one-time-code" keyboardType="number-pad" />}
          {mode !== 'forgot' && <Field label={mode === 'reset' ? t('New password') : t('Password')} value={form.password} onChangeText={set('password')} secureTextEntry autoCapitalize="none"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} onSubmitEditing={submit} />}
          <ErrorText>{error}</ErrorText>
          <Button onPress={submit} disabled={busy}>{t(ACTION[mode])}</Button>
          {portal && mode === 'login' && <Button kind="outline" onPress={() => void Linking.openURL('/portal/patient')}>{t('More ways to log in')}</Button>}
          {mode === 'login' && <Button kind="outline" onPress={() => go('new')}>{t('Create an account')}</Button>}
          {mode === 'login' && <Button kind="outline" onPress={() => go('forgot')}>{t('Forgot password')}</Button>}
          {mode === 'reset' && <Button kind="outline" onPress={() => go('forgot')}>{t('Send another code')}</Button>}
          {mode !== 'login' && <Button kind="outline" onPress={() => go('login')}>{t('Back to log in')}</Button>}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}
