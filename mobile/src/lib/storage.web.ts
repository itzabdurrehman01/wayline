const KEY = 'wayline.patient-token'
export const loadToken = async () => localStorage.getItem(KEY)
export const saveToken = async (token: string | null) => { if (token) localStorage.setItem(KEY, token); else localStorage.removeItem(KEY) }
