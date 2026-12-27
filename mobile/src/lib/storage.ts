import * as SecureStore from 'expo-secure-store'

const KEY = 'wayline.token'
export const loadToken = () => SecureStore.getItemAsync(KEY)
export const saveToken = (token: string | null) => token ? SecureStore.setItemAsync(KEY, token) : SecureStore.deleteItemAsync(KEY)
/** Choices that belong to this phone, such as its language. */
export const loadChoice = (name: string) => SecureStore.getItemAsync(`wayline.${name}`)
export const saveChoice = (name: string, value: string) => SecureStore.setItemAsync(`wayline.${name}`, value)
