import { useEffect, useState } from 'react'
import { Image, Modal, Pressable, ScrollView, View, useWindowDimensions } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Screen, useMine } from '../components/Mine'
import { Body, Bold, Button, C, ErrorText, Title } from '../components/ui'
import { picture, type Scan } from '../lib/api'
import { dayName, t } from '../lib/language'
import { useSession } from '../lib/session'

const day = (at: string) => { const d = new Date(at); return dayName(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`) }

export default function Scans() {
  const { data, error } = useMine<Scan[]>('/my/scans')
  return (
    <Screen loading={!data} error={error}>
      {data?.length === 0 && <Body>{t('When a doctor orders an X-ray or a scan, its report and pictures appear here.')}</Body>}
      {!!data?.length && <Body style={{ color: C.soft }}>{t('Your doctor explains what a scan means for you. If you’re worried, ask at your next visit.')}</Body>}
      {data?.map((s) => (
        <View key={s.id} style={{ backgroundColor: C.paper, borderRadius: 14, padding: 16, gap: 10 }}>
          <Title style={{ fontSize: 22 }}>{t(s.name)}</Title><Body style={{ color: C.soft }}>{day(s.doneAt ?? s.at)}</Body>
          {s.status === 'ordered' ? <Body>{t('Not done yet. The report appears here as soon as it’s ready.')}</Body> : <>
            <Bold>{s.conclusion}</Bold><Body>{s.findings}</Body>
            {s.images.map((i) => <Picture key={i} path={`/my/scans/${s.id}/images/${i}`} name={t(s.name)} />)}
            {s.sample && s.images.length > 0 && <Body style={{ color: C.soft }}>{t('Sample drawing')}</Body>}
            <Body style={{ color: C.soft }}>{t('Written by {name}', { name: s.reportedBy ?? '' })}{s.corrected ? `. ${t('This report was corrected.')}` : ''}</Body>
          </>}
        </View>
      ))}
    </Screen>
  )
}

/** Fetched with the patient's login and kept only in memory. */
function Picture({ path, name }: { path: string; name: string }) {
  const { member } = useSession()
  const [uri, setUri] = useState(''), [error, setError] = useState(''), [open, setOpen] = useState(false), [size, setSize] = useState(1)
  const { width, height } = useWindowDimensions()
  useEffect(() => {
    let gone = false
    picture(`${path}${member ? `?member=${member}` : ''}`).then((blob) => new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = fail; r.readAsDataURL(blob) }))
      .then((x) => { if (!gone) setUri(x) }).catch(() => { if (!gone) setError(t('The picture didn’t load. Try again later.')) })
    return () => { gone = true }
  }, [path, member])
  if (error) return <ErrorText>{error}</ErrorText>
  if (!uri) return <View style={{ height: 220, borderRadius: 10, backgroundColor: '#000' }} />
  const side = Math.min(width, height * 0.75) * size
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`${t('Open the picture')}: ${name}`} onPress={() => setOpen(true)}><Image source={{ uri }} resizeMode="contain" style={{ height: 220, borderRadius: 10, backgroundColor: '#000' }} /></Pressable>
    <Modal visible={open} animationType="fade" onRequestClose={() => setOpen(false)}>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}><ScrollView horizontal contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}><Image source={{ uri }} accessibilityLabel={name} resizeMode="contain" style={{ width: side, height: side }} /></ScrollView></ScrollView>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 12, justifyContent: 'center' }}>
          <Button kind="light" disabled={size >= 4} onPress={() => setSize(size + 1)}>{t('Bigger')}</Button><Button kind="light" disabled={size <= 1} onPress={() => setSize(size - 1)}>{t('Smaller')}</Button><Button kind="light" onPress={() => { setOpen(false); setSize(1) }}>{t('Close')}</Button>
        </View>
      </SafeAreaView>
    </Modal>
  </>
}
