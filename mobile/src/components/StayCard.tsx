import { useEffect, useState } from 'react'
import { View } from 'react-native'
import type { Stay } from '../lib/api'
import { place, t } from '../lib/language'
import { useSession } from '../lib/session'
import { Body, Bold, C, Title } from './ui'

/** On the home screen while someone is on a ward: where they are, and when family can come. */
export function StayCard() {
  const { call, member, visit } = useSession()
  const [stay, setStay] = useState<Stay | null>(null)
  useEffect(() => {
    let current = true
    const load = () => { call<Stay | null>(`/my/stay${member ? `?member=${member}` : ''}`).then((s) => { if (current) setStay(s) }).catch(() => {}) } // the next try is soon
    load()
    const timer = setInterval(load, 60_000) // a stay can outlast the visit that began it
    return () => { current = false; clearInterval(timer) }
  }, [call, member, visit])
  if (!stay) return null
  return (
    <View style={{ backgroundColor: C.paper, borderRadius: 14, borderStartWidth: 8, borderStartColor: '#6A4BB5', padding: 16, gap: 6 }}>
      <Bold>{stay.status === 'waiting' ? t('Waiting for a bed') : t('You’re staying in hospital')}</Bold>
      <Title>{stay.bed ? `${place(stay.ward, stay.location)}\n${t(stay.bed)}` : place(stay.ward, stay.location)}</Title>
      <Body>{stay.status === 'waiting' ? t('A nurse will take you there when it’s ready.') : t('Visitors can come from {a} to {b}, up to {n} at a time. They get a pass at reception.', { a: stay.visitFrom, b: stay.visitTo, n: stay.visitors })}</Body>
    </View>
  )
}
