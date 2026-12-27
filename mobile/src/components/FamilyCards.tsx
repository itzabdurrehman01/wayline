import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { comma, dayName, t } from '../lib/language'
import { useSession } from '../lib/session'
import { Body, Bold, C, Title } from './ui'

type Dose = { dose: string; name: string; dueOn: string; state: 'given' | 'overdue' | 'due' | 'soon' | 'later' | 'missed'; given: { givenOn: string } | null }
type Family = {
  card: { visits: { key: string; name: string; doses: Dose[] }[] } | null
  pregnancies: { id: number; status: string; days: number; dueOn: string; nextWeek: number | null }[]
}
const SAYS = { overdue: 'Overdue', due: 'Due now', soon: 'Due soon', later: 'Later', missed: 'Ask the nurse' }
const withYear = (day: string) => `${dayName(day, false)} ${day.slice(0, 4)}`

/** A child's vaccination card, or a pregnancy, when the person on screen has one. */
export function FamilyCards() {
  const { call, member, visit } = useSession()
  const [family, setFamily] = useState<Family | null>(null)
  useEffect(() => { call<Family>(`/my/family${member ? `?member=${member}` : ''}`).then(setFamily).catch(() => {}) }, [call, member, visit])
  const now = family?.pregnancies.find((p) => p.status === 'current')
  return (
    <>
      {now && <View style={{ gap: 12 }}><Title style={{ fontSize: 22 }}>{t('Pregnancy')}</Title>
        <View style={{ backgroundColor: C.paper, borderRadius: 10, padding: 16, gap: 8 }}>
          <Bold>{t('{w} weeks', { w: Math.floor(now.days / 7) })}</Bold><Body>{t('Your baby is due around {day}.', { day: withYear(now.dueOn) })}</Body>
          {!!now.nextWeek && <Body>{t('Your next visit is around week {n}.', { n: now.nextWeek })}</Body>}
          <View accessible accessibilityLabel={t('Week {n}', { n: Math.floor(now.days / 7) })} style={{ height: 12, borderRadius: 6, backgroundColor: C.ground, overflow: 'hidden', flexDirection: 'row' }}><View style={{ width: `${Math.min(100, now.days / 2.8)}%`, backgroundColor: C.brand }} /></View>
        </View></View>}
      {family?.card && <View style={{ gap: 12 }}><Title style={{ fontSize: 22 }}>{t('Vaccination card')}</Title>
        <View style={{ backgroundColor: C.paper, borderRadius: 10, padding: 16, gap: 18 }}>
          {family.card.visits.map((v) => <View key={v.key} style={{ gap: 6 }}><Bold>{t(v.name)}</Bold>
            {v.doses.map((d) => <View key={d.dose} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}><Body style={{ flex: 1 }}>{t(d.name)}</Body>
              <Body style={{ color: d.state === 'overdue' ? C.red : d.state === 'due' ? C.ink : C.soft, flexShrink: 1 }}>{d.given ? `✓ ${withYear(d.given.givenOn)}` : d.state === 'missed' ? t(SAYS.missed) : `${t(SAYS[d.state as keyof typeof SAYS])}${comma()}${withYear(d.dueOn)}`}</Body></View>)}</View>)}
        </View></View>}
    </>
  )
}
