// The last answers from the hospital, kept on this phone for when there's no signal.
// Only the place in line, appointments and family names. Never health records or bills.
import AsyncStorage from '@react-native-async-storage/async-storage'

const PREFIX = 'wayline.copy.'
export const loadCopy = (name: string) => AsyncStorage.getItem(PREFIX + name)
export const saveCopy = (name: string, value: string) => AsyncStorage.setItem(PREFIX + name, value)
export async function clearCopies() {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX))
  await Promise.all(keys.map((k) => AsyncStorage.removeItem(k)))
}
export const openWithoutConnection = () => {} // an installed app always opens
