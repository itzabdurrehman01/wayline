const KEY = 'wayline.patient-token'
export const loadToken = async () => localStorage.getItem(KEY)
export const saveToken = async (token: string | null) => { if (token) localStorage.setItem(KEY, token); else localStorage.removeItem(KEY) }
/** Choices that belong to this browser, such as its language. */
export const loadChoice = async (name: string) => localStorage.getItem(`wayline.app.${name}`)
export const saveChoice = async (name: string, value: string) => { localStorage.setItem(`wayline.app.${name}`, value) }
