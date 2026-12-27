import { router } from 'expo-router'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Body, Bold, Button, C, ErrorText, Field, Title } from '../components/ui'
import { t } from '../lib/language'
import type { Person } from '../lib/api'
import { useSession } from '../lib/session'

/** Add or remove the people this account looks after. */
export default function People() {
  const { people, call, selectPerson, refresh, member } = useSession()
  const [name, setName] = useState('')
  const [removing, setRemoving] = useState<Person | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(work: () => Promise<void>) {
    setBusy(true); setError('')
    try { await work() } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  const add = () => run(async () => {
    const { id } = await call<{ id: number }>('/my/people', { name: name.trim() })
    selectPerson(id)
    router.back()
  })
  const remove = (p: Person) => run(async () => {
    await call(`/my/people/${p.id}`, undefined, 'DELETE')
    if (member === p.id) selectPerson(null); else await refresh()
    setRemoving(null)
  })
  const family = people.filter((p) => p.id !== null)
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 18, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <Title>{t('People you look after')}</Title>
        <Body>{t('Add a child or a parent to join queues and book for them from this phone. Each person gets their own place in line.')}</Body>
        {family.map((p) => (
          <View key={p.id} style={{ backgroundColor: C.paper, borderRadius: 10, padding: 16, gap: 10 }}>
            <Bold>{p.name}</Bold>
            {removing?.id === p.id ? <>
              <Body>{t('Remove {name}? Their past visits stay in your list.', { name: p.name })}</Body>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button disabled={busy} onPress={() => remove(p)}>{t('Remove')}</Button><Button kind="outline" onPress={() => setRemoving(null)}>{t('Keep')}</Button></View>
            </> : <Button kind="outline" onPress={() => { setError(''); setRemoving(p) }}>{t('Remove {name}', { name: p.name })}</Button>}
          </View>
        ))}
        <ErrorText>{error}</ErrorText>
        <Field label={t('Their full name')} value={name} onChangeText={setName} maxLength={80} autoComplete="off" />
        <Button disabled={busy || name.trim().length < 2} onPress={add}>{t('Add person')}</Button>
        <Button kind="outline" onPress={() => router.back()}>{t('Go back')}</Button>
      </ScrollView>
    </SafeAreaView>
  )
}
