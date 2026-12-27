import { View } from 'react-native'
import { place, t } from '../lib/language'
import type { Visit } from '../lib/api'
import { Body, Bold, C } from './ui'

const STATUS: Record<string, string> = {
  done: 'Done', waiting: 'You are here', called: 'Your turn', serving: 'Being seen', skipped: 'Skipped', no_show: 'Missed', cancelled: 'Left the queue', planned: 'Later',
}

/** The visit as a hospital floor line: finished stops are solid, later ones are open. */
export function Journey({ visit }: { visit: Pick<Visit, 'steps' | 'planned'> }) {
  const stops = [...visit.steps.map((s) => ({ ...s, status: s.status as string })), ...visit.planned.map((p) => ({ ...p, status: 'planned' }))]
  return (
    <View accessibilityRole="list">
      {stops.map((stop, i) => {
        const here = ['waiting', 'called', 'serving', 'skipped'].includes(stop.status)
        const next = stops[i + 1]
        return (
          <View key={i} style={{ flexDirection: 'row', minHeight: 72 }}>
            <View style={{ width: 36, alignItems: 'center' }}>
              {next && <View style={{ position: 'absolute', top: 14, bottom: -14, width: 8, backgroundColor: next.color, opacity: next.status === 'planned' ? 0.35 : 1 }} />}
              <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 6, borderColor: stop.color, backgroundColor: stop.status === 'done' ? stop.color : here ? C.amber : C.ground }} />
            </View>
            <View style={{ flex: 1, paddingStart: 10 }}>
              <Bold>{t(stop.department)}</Bold>
              <Body style={{ color: C.soft }}>{place(stop.queue, stop.location)}</Body>
            </View>
            <Bold style={{ color: here ? C.ink : C.soft }}>{t(STATUS[stop.status])}</Bold>
          </View>
        )
      })}
    </View>
  )
}
