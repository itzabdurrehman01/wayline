// Loaded only when the hospital has set up Clerk. Clerk proves who someone is; our server then decides what they may open.
import { ClerkLoaded, ClerkLoading, ClerkProvider, SignIn, SignUp, useAuth, useClerk } from '@clerk/react'
import { useEffect, useRef, useState } from 'react'
import { useTheme } from './theme.ts'

type Props = { register: boolean; color: string; onToken: (token: string) => Promise<void> }

function Exchange({ register, onToken }: Props) {
  const { isSignedIn, getToken } = useAuth(), clerk = useClerk()
  const [error, setError] = useState('')
  const busy = useRef(false)
  useEffect(() => {
    if (!isSignedIn || busy.current) return
    busy.current = true
    void (async () => {
      let problem = ''
      try {
        const token = await getToken()
        if (!token) throw new Error('Clerk didn’t confirm the login. Try again.')
        await onToken(token)
      } catch (e) { problem = (e as Error).message }
      // Wayline has its own login now. Leaving Clerk's open would let the next person at a shared computer walk in.
      await clerk.signOut(() => {}).catch(() => {})
      setError(problem); busy.current = false
    })()
  }, [isSignedIn])
  const here = location.pathname
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {isSignedIn ? <p>Opening your portal…</p> : register ? <SignUp routing="hash" signInUrl={here} forceRedirectUrl={here} /> : <SignIn routing="hash" signUpUrl={here} forceRedirectUrl={here} withSignUp={false} />}
    </>
  )
}
export default function ClerkEntry({ publishableKey, ...props }: Props & { publishableKey: string }) {
  const { theme } = useTheme()
  const dark = theme === 'dark'
  return (
    <ClerkProvider publishableKey={publishableKey} telemetry={false} appearance={{ elements: { footerAction__signIn: { display: 'none' }, footerAction__signUp: { display: 'none' } }, variables: { colorPrimary: props.color, colorPrimaryForeground: '#ffffff', borderRadius: '10px', fontFamily: 'Plus Jakarta Sans Variable, sans-serif', ...(dark && { colorBackground: '#0d2a26', colorForeground: '#e9f5f1', colorInput: '#061b18', colorInputForeground: '#e9f5f1' }) } }}>
      <ClerkLoading><p>Loading the login…</p></ClerkLoading>
      <ClerkLoaded><Exchange {...props} /></ClerkLoaded>
    </ClerkProvider>
  )
}
