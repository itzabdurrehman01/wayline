import { CameraView, useCameraPermissions } from 'expo-camera'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Body, Button, ErrorText } from '../components/ui'
import { t } from '../lib/language'
import { useSession } from '../lib/session'

export default function Scan() {
  const { change, member, people } = useSession()
  const [permission, requestPermission] = useCameraPermissions()
  const [error, setError] = useState('')
  const handled = useRef(false) // the camera reports the same code many times a second

  async function onScan(code: string) {
    if (handled.current) return
    handled.current = true
    try { await change('/my/scan', { code, memberId: member }); router.back() } catch (e) { setError((e as Error).message) }
  }
  if (!permission) return null
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, padding: 16, gap: 16 }}>
      {!permission.granted ? <>
        <Body>{t('Wayline needs the camera to read the check-in poster. You can also check in at reception.')}</Body>
        <Button onPress={requestPermission}>{t('Allow camera')}</Button>
      </> : <>
        <Body>{member ? t('Point the camera at the poster by your waiting area to check in {name}.', { name: people.find((p) => p.id === member)?.name ?? '' }) : t('Point the camera at the poster by your waiting area.')}</Body>
        <View style={{ flex: 1, borderRadius: 6, overflow: 'hidden' }}>
          <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { void onScan(data) }} />
        </View>
        <ErrorText>{error}</ErrorText>
        {!!error && <Button onPress={() => { handled.current = false; setError('') }}>{t('Scan again')}</Button>}
      </>}
      <Button kind="outline" onPress={() => router.back()}>{t('Cancel')}</Button>
    </SafeAreaView>
  )
}
