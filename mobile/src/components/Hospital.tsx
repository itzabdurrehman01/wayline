import { useEffect, useState } from 'react'
import { Linking, Pressable, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { t } from '../lib/language'
import { API_URL, type HospitalInfo } from '../lib/api'
import { useSession } from '../lib/session'
import { Body, Bold, C } from './ui'

function useHospital() {
  const { call } = useSession()
  const [hospital, setHospital] = useState<HospitalInfo | null>(null)
  useEffect(() => {
    const load = () => { call<HospitalInfo>('/hospital').then(setHospital).catch(() => {}) } // the next try is soon
    load()
    const timer = setInterval(load, 60_000)
    return () => clearInterval(timer)
  }, [call])
  return hospital
}

export function Notice() {
  const hospital = useHospital()
  if (!hospital?.notice) return null
  return <View style={{ backgroundColor: C.ink, borderRadius: 10, padding: 14 }}><Bold style={{ color: '#fff' }}>{t(hospital.name)}</Bold><Body style={{ color: '#fff' }}>{t(hospital.notice)}</Body></View>
}

export function Contact() {
  const hospital = useHospital()
  if (!hospital || !(hospital.address || hospital.phone || hospital.emergency)) return null
  const phone = (label: string, number: string) => number ? (
    <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL(`tel:${number.replace(/[^\d+]/g, '')}`) }} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Body>{label} <Bold style={{ textDecorationLine: 'underline' }}>{number}</Bold></Body>
    </Pressable>
  ) : null
  return <View><Bold>{t(hospital.name)}</Bold>{!!hospital.address && <Body>{t(hospital.address)}</Body>}{phone(t('Phone'), hospital.phone)}{phone(t('Emergency'), hospital.emergency)}
    {hospital.ambulancePage && <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL(`${API_URL}/ambulance`) }} style={{ minHeight: 44, justifyContent: 'center' }}><Bold style={{ textDecorationLine: 'underline' }}>{t('Can’t call? Ask for an ambulance here')}</Bold></Pressable>}</View>
}

/** Whose visit is on screen. Each person's token shows, so nobody's turn is missed. */
export function PersonSwitcher() {
  const { people, member, selectPerson } = useSession()
  const chip = (key: string, label: string, detail: string | null, selected: boolean, press: () => void) => (
    <Pressable key={key} accessibilityRole="radio" aria-checked={selected} onPress={press}
      style={{ minHeight: 48, paddingHorizontal: 16, paddingVertical: 6, justifyContent: 'center', borderRadius: 24, borderWidth: 1.5, borderColor: C.ink, backgroundColor: selected ? C.ink : 'transparent' }}>
      <Bold style={{ color: selected ? '#fff' : C.ink }}>{label}{detail ? `  ${detail}` : ''}</Bold>
    </Pressable>
  )
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0 }}>
      {people.length > 1 && people.map((p) => chip(String(p.id), p.id === null ? t('Me') : p.name.split(' ')[0], p.token, member === p.id, () => selectPerson(p.id)))}
      {chip('add', people.length > 1 ? t('Edit family') : t('Add family'), null, false, () => router.push('/people'))}
    </ScrollView>
  )
}
