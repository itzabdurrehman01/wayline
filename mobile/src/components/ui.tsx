import type { ReactNode } from 'react'
import { isUrdu, speech } from '../lib/language'
import { Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextProps, type TextStyle } from 'react-native'

export const C = { ink: '#0b2b26', soft: '#47625d', ground: '#edf4f2', paper: '#ffffff', rule: '#cbdcd7', amber: '#ffc23c', red: '#ae221b', brand: '#0a6b54' }
export const F = { body: 'PlusJakartaSans_400Regular', bold: 'PlusJakartaSans_700Bold', sign: 'PlusJakartaSans_800ExtraBold', urdu: 'NotoNastaliqUrdu_400Regular', urduBold: 'NotoNastaliqUrdu_700Bold' }

// Nastaliq slopes downwards, so it needs far taller lines than Latin letters.
function shape(base: TextStyle, style: StyleProp<TextStyle>, bold = false): TextStyle {
  const flat = { ...base, ...StyleSheet.flatten(style) }
  const size = Math.round((flat.fontSize ?? 17) * speech.scale)
  if (!isUrdu() || StyleSheet.flatten(style)?.fontFamily === F.sign) return { ...flat, ...(isUrdu() && { textAlign: flat.textAlign ?? 'right' }), fontSize: size, lineHeight: Math.round((flat.lineHeight ?? size * 1.4) * speech.scale) }
  const small = Math.round(size * (size > 20 ? 0.85 : 0.95)), face = bold ? F.urduBold : F.urdu
  return { ...flat, fontFamily: Platform.OS === 'web' ? `${F.body}, ${face}` : face, fontSize: small, lineHeight: Math.round(small * 2.15), writingDirection: 'rtl', textAlign: flat.textAlign ?? (Platform.OS === 'web' ? undefined : 'right') }
}
export const Body = ({ style, ...p }: TextProps) => <Text {...p} style={shape(s.body, style)} />
export const Bold = ({ style, ...p }: TextProps) => <Text {...p} style={shape({ ...s.body, fontFamily: F.bold }, style, true)} />
export const Title = ({ style, ...p }: TextProps) => <Text accessibilityRole="header" {...p} style={shape(s.title, style, true)} />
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
  title: { fontFamily: F.sign, fontSize: 25, lineHeight: 32, letterSpacing: -0.6, color: C.ink },
  button: { minHeight: 52, borderRadius: 14, paddingHorizontal: 18, justifyContent: 'center', backgroundColor: C.brand, borderWidth: 1.5, borderColor: C.brand },
  outline: { backgroundColor: 'transparent', borderColor: C.soft },
  light: { backgroundColor: '#fff', borderColor: '#fff' },
  input: { minHeight: 50, borderWidth: 1.5, borderColor: C.soft, borderRadius: 12, backgroundColor: '#fff', paddingHorizontal: 12, fontFamily: F.body, fontSize: 17, color: C.ink },
})
