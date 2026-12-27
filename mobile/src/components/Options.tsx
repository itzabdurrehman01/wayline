import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { request, type HospitalInfo } from '../lib/api'
import { isUrdu, speech, t, type Language } from '../lib/language'
import { useSession } from '../lib/session'
import { Body, Bold, C } from './ui'

/** One choice from a few. */
export function Options<T extends string>({ options, value, onChange }: { options: Record<T, string>; value: T | null; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(Object.keys(options) as T[]).map((k) => (
      <Pressable key={k} accessibilityRole="radio" accessibilityState={{ checked: value === k }} onPress={() => onChange(k)}
        style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1.5, borderRadius: 10, borderColor: C.ink, backgroundColor: value === k ? C.ink : C.paper }}>
        <Bold style={{ color: value === k ? '#fff' : C.ink }}>{options[k]}</Bold></Pressable>))}</View>
  )
}

/** Shown when the hospital offers Urdu, or to someone already using it. */
export function LanguagePicker({ always }: { always?: boolean }) {
  const { setLanguage } = useSession()
  const [offered, setOffered] = useState(false)
  useEffect(() => { request<HospitalInfo>(null, '/hospital').then((h) => setOffered(h.urdu)).catch(() => {}) }, [])
  if (!offered && !isUrdu() && !always) return null
  return <View style={{ gap: 8 }}><Options<Language> options={{ en: 'English', ur: 'اردو' }} value={speech.language} onChange={setLanguage} />
    {isUrdu() && <Body style={{ color: C.soft }}>{t('This Urdu is a draft. If something isn’t clear, ask the staff.')}</Body>}</View>
}
