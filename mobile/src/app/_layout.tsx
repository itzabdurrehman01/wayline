import { AtkinsonHyperlegible_400Regular, AtkinsonHyperlegible_700Bold } from '@expo-google-fonts/atkinson-hyperlegible'
import { Overpass_900Black } from '@expo-google-fonts/overpass'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { C, F } from '../components/ui'
import { SessionProvider, useSession } from '../lib/session'

void SplashScreen.preventAutoHideAsync()

export default function Layout() {
  return <SessionProvider><StatusBar style="dark" /><Screens /></SessionProvider>
}

function Screens() {
  const { ready, user } = useSession()
  const [loaded, fontError] = useFonts({ AtkinsonHyperlegible_400Regular, AtkinsonHyperlegible_700Bold, Overpass_900Black })
  const show = ready && (loaded || !!fontError)
  useEffect(() => { if (show) void SplashScreen.hideAsync() }, [show])
  if (!show) return null
  return (
    <Stack screenOptions={{
      headerStyle: { backgroundColor: C.paper }, headerTintColor: C.ink, headerTitleStyle: { fontFamily: F.sign, fontSize: 20 }, contentStyle: { backgroundColor: C.ground },
    }}>
      <Stack.Protected guard={!!user}>
        <Stack.Screen name="index" options={{ title: 'Wayline' }} />
        <Stack.Screen name="scan" options={{ title: 'Scan to check in', presentation: 'modal' }} />
        <Stack.Screen name="book" options={{ title: 'Choose a time' }} />
        <Stack.Screen name="history" options={{ title: 'Past visits' }} />
        <Stack.Screen name="health" options={{ title: 'Health record' }} />
        <Stack.Screen name="bills" options={{ title: 'Bills' }} />
        <Stack.Screen name="people" options={{ title: 'Your family' }} />
      </Stack.Protected>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  )
}
