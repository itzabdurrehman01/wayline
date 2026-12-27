import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSession } from '../lib/session'
import { PersonSwitcher } from './Hospital'
import { C, ErrorText } from './ui'

/** A list that belongs to the person on screen. A slow answer never shows one person's list as another's. */
export function useMine<T>(path: string) {
  const { call, member, visit } = useSession()
  const [data, setData] = useState<T | null>(null), [error, setError] = useState('')
  const shown = useRef(member)
  const load = useCallback(async () => {
    try { const next = await call<T>(`${path}${member ? `?member=${member}` : ''}`); if (shown.current === member) { setData(next); setError('') } } catch (e) { if (shown.current === member) setError((e as Error).message) }
  }, [call, member, path])
  useEffect(() => { shown.current = member; setData(null) }, [member])
  useEffect(() => { void load() }, [load, visit])
  return { data, error, load }
}

export const Screen = ({ loading, error, children }: { loading: boolean; error: string; children: ReactNode }) => (
  <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={{ padding: 16, gap: 18, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
      <PersonSwitcher /><ErrorText>{error}</ErrorText>{loading && !error && <ActivityIndicator color={C.ink} />}{children}
    </ScrollView>
  </SafeAreaView>
)
