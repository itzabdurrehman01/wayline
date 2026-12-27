import * as SecureStore from 'expo-secure-store'

const KEY = 'wayline.token'
export const loadToken = () => SecureStore.getItemAsync(KEY)
export const saveToken = (token: string | null) => token ? SecureStore.setItemAsync(KEY, token) : SecureStore.deleteItemAsync(KEY)
/** Choices that belong to this phone, such as its language. */
export const loadChoice = (name: string) => SecureStore.getItemAsync(`wayline.${name}`)
export const saveChoice = (name: string, value: string) => SecureStore.setItemAsync(`wayline.${name}`, value)
/** The code that renews the login. It changes at every use. */
export const loadRenewal = () => SecureStore.getItemAsync('wayline.renewal')
export const saveRenewal = (code: string | null) => code ? SecureStore.setItemAsync('wayline.renewal', code) : SecureStore.deleteItemAsync('wayline.renewal')
/** Tells the server to hand the code over, because a phone app has no cookies. */
export const APP: Record<string, string> = { 'x-wayline-app': '1' }
