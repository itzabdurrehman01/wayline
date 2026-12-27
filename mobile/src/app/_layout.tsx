import { PlusJakartaSans_400Regular, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans'
import { useFonts } from 'expo-font'
import { Platform, View } from 'react-native'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { C, F } from '../components/ui'
import { isUrdu, t } from '../lib/language'
import { SessionProvider, useSession } from '../lib/session'

void SplashScreen.preventAutoHideAsync()

export default function Layout() {
  return <SessionProvider><StatusBar style="dark" /><Screens /></SessionProvider>
}

function Screens() {
  const { ready, user, language } = useSession() // reading it redraws the titles when it changes
  void language
  const [loaded, fontError] = useFonts({ PlusJakartaSans_400Regular, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold })
  const show = ready && (loaded || !!fontError)
  useEffect(() => { if (show) void SplashScreen.hideAsync() }, [show])
  if (!show) return null
  return (
    <Stack screenLayout={({ children }) => <View {...{ dir: isUrdu() ? 'rtl' : 'ltr' }} style={{ flex: 1, direction: isUrdu() ? 'rtl' : 'ltr' }}>{children}</View>} screenOptions={{
      headerStyle: { backgroundColor: C.paper }, headerTintColor: C.ink, headerTitleStyle: isUrdu() ? { fontFamily: Platform.OS === 'web' ? `${F.sign}, ${F.urduBold}` : F.urduBold, fontSize: 18 } : { fontFamily: F.sign, fontSize: 20 }, contentStyle: { backgroundColor: C.ground },
    }}>
      <Stack.Protected guard={!!user}>
        <Stack.Screen name="index" options={{ title: 'Wayline' }} />
        <Stack.Screen name="scan" options={{ title: t('Scan to check in'), presentation: 'modal' }} />
        <Stack.Screen name="book" options={{ title: t('Choose a time') }} />
        <Stack.Screen name="history" options={{ title: t('Past visits') }} />
        <Stack.Screen name="health" options={{ title: t('Health record') }} />
        <Stack.Screen name="bills" options={{ title: t('Bills') }} />
        <Stack.Screen name="ask" options={{ title: t('Ask the hospital') }} />
        <Stack.Screen name="prices" options={{ title: t('What things cost') }} />
        <Stack.Screen name="people" options={{ title: t('Your family') }} />
        <Stack.Screen name="privacy" options={{ title: t('Your data') }} />
        <Stack.Screen name="settings" options={{ title: t('Settings') }} />
      </Stack.Protected>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  )
}
