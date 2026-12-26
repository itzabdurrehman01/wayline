import * as SecureStore from 'expo-secure-store'

const KEY = 'wayline.token'
export const loadToken = () => SecureStore.getItemAsync(KEY)
export const saveToken = (token: string | null) => token ? SecureStore.setItemAsync(KEY, token) : SecureStore.deleteItemAsync(KEY)
