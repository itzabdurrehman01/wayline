import Constants from 'expo-constants'
import * as Device from 'expo-device'
import { isRunningInExpoGo } from 'expo'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'

// While the app is open, its own banner shows alerts, so hide the system one.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: false, shouldShowList: false }),
})

/** Returns null where push can't work: simulators, Expo Go, or before `eas init`. */
export async function getPushToken(): Promise<string | null> {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId
  if (!projectId || !Device.isDevice || isRunningInExpoGo()) return null
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('queue', { name: 'Queue updates', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 250, 250, 250] })
  }
  let { granted } = await Notifications.getPermissionsAsync()
  if (!granted) ({ granted } = await Notifications.requestPermissionsAsync())
  return granted ? (await Notifications.getExpoPushTokenAsync({ projectId })).data : null
}
