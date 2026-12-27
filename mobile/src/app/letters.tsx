import { useState } from 'react'
import { Share, View } from 'react-native'
import { Screen, useMine } from '../components/Mine'
import { Body, Bold, Button, C, ErrorText, Title } from '../components/ui'
import type { Referral } from '../lib/api'
import { dayName, t } from '../lib/language'
import { useSession } from '../lib/session'

const day = (at: string) => { const d = new Date(at); return dayName(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`) }

export default function Letters() {
  const { data, error, load } = useMine<Referral[]>('/my/letters')
  return (
    <Screen loading={!data} error={error}>
      {data?.length === 0 && <Body>{t('When a doctor sends you to another hospital, the letter appears here.')}</Body>}
      {!!data?.length && <Body style={{ color: C.soft }}>{t('These letters go with you to another hospital. You decide whether their link stays open.')}</Body>}
      {data?.map((r) => <Letter key={r.id} r={r} load={load} />)}
    </Screen>
  )
}

function Letter({ r, load }: { r: Referral; load: () => Promise<void> }) {
  const { call, member } = useSession()
  const [link, setLink] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work(); await load() } catch (e) { setError((e as Error).message) } setBusy(false) }
  const closed = r.stopped || r.expired
  return (
    <View style={{ backgroundColor: C.paper, borderRadius: 14, padding: 16, gap: 10 }}>
      <Title style={{ fontSize: 22 }}>{r.hospital}</Title>
      <View><Bold>{r.department}</Bold><Body style={{ color: C.soft }}>{day(r.at)}</Body></View>
      <Body>{r.reason}</Body><Body style={{ color: C.soft }}>{t('Written by {name}', { name: r.doctor })}</Body>
      {!!r.reply && <View style={{ borderStartWidth: 4, borderStartColor: C.brand, paddingStart: 12 }}><Bold>{t('Reply from {name}', { name: r.repliedBy! })}</Bold><Body>{r.reply}</Body></View>}
      <Body style={{ color: C.soft }}>{closed ? t('The link is closed. Nobody can open it.') : t('Whoever has the link can read it until {day}.', { day: day(r.openUntil) })}</Body>
      <ErrorText>{error}</ErrorText>
      {!!link && <View style={{ gap: 8 }}><Body>{t('Give this link only to the hospital you’re going to. It’s shown only now.')}</Body><Bold selectable>{link}</Bold><Button onPress={() => { Share.share({ message: link }).catch(() => {}) }}>{t('Share the link')}</Button></View>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button kind="outline" disabled={busy} onPress={() => void run(async () => setLink((await call<{ link: string }>(`/my/letters/${r.id}/link`, { memberId: member })).link))}>{t('Make a new link')}</Button>
        {!closed && <Button kind="outline" disabled={busy} onPress={() => void run(async () => { await call(`/my/letters/${r.id}/stop`, { memberId: member }); setLink('') })}>{t('Close the link')}</Button>}
      </View>
    </View>
  )
}
