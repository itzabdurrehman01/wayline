import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type TextProps } from 'react-native'

export const C = { ink: '#10262b', soft: '#4b6268', ground: '#e8eef0', paper: '#ffffff', rule: '#c3d0d4', amber: '#ffc93c', red: '#a8201a' }
export const F = { body: 'AtkinsonHyperlegible_400Regular', bold: 'AtkinsonHyperlegible_700Bold', sign: 'Overpass_900Black' }

export const Body = ({ style, ...p }: TextProps) => <Text {...p} style={[s.body, style]} />
export const Bold = ({ style, ...p }: TextProps) => <Text {...p} style={[s.body, { fontFamily: F.bold }, style]} />
export const Title = ({ style, ...p }: TextProps) => <Text accessibilityRole="header" {...p} style={[s.title, style]} />
export const ErrorText = ({ children }: { children: ReactNode }) => children ? <Bold accessibilityRole="alert" style={{ color: C.red }}>{children}</Bold> : null

export function Button({ children, onPress, disabled, kind = 'solid' }: { children: string; onPress: () => void; disabled?: boolean; kind?: 'solid' | 'outline' | 'light' }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={({ pressed }) => [s.button, kind === 'outline' && s.outline, kind === 'light' && s.light, (pressed || disabled) && { opacity: 0.6 }]}>
      <Bold style={{ color: kind === 'solid' ? '#fff' : C.ink, textAlign: 'center' }}>{children}</Bold>
    </Pressable>
  )
}

export function Field({ label, ...p }: TextInputProps & { label: string }) {
  return <View style={{ gap: 4 }}><Bold>{label}</Bold><TextInput accessibilityLabel={label} {...p} style={s.input} /></View>
}

const s = StyleSheet.create({
  body: { fontFamily: F.body, fontSize: 17, lineHeight: 24, color: C.ink },
  title: { fontFamily: F.sign, fontSize: 26, lineHeight: 32, color: C.ink },
  button: { minHeight: 52, borderRadius: 10, paddingHorizontal: 18, justifyContent: 'center', backgroundColor: C.ink, borderWidth: 1.5, borderColor: C.ink },
  outline: { backgroundColor: 'transparent' },
  light: { backgroundColor: '#fff', borderColor: '#fff' },
  input: { minHeight: 50, borderWidth: 1.5, borderColor: C.ink, borderRadius: 10, backgroundColor: '#fff', paddingHorizontal: 12, fontFamily: F.body, fontSize: 17, color: C.ink },
})
