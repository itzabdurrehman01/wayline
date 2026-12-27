import { useState } from 'react'
import { Platform, Pressable, Share, View } from 'react-native'
import { t } from '../lib/language'
import { API_URL, type Visit } from '../lib/api'
import { useSession } from '../lib/session'
import { Body, Bold, Button, C, ErrorText, F, Title } from './ui'

const WORDS = ['Very bad', 'Bad', 'Fine', 'Good', 'Very good']

export function Rate({ visit }: { visit: Visit }) {
  const { change } = useSession()
  const [error, setError] = useState('')
  async function rate(rating: number) {
    try { await change(`/track/${visit.code}/feedback`, { rating }); setError('') } catch (e) { setError((e as Error).message) }
  }
  return (
    <View style={{ gap: 10 }}>
      <Title>{t('How was your visit?')}</Title>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {WORDS.map((word, i) => {
          const chosen = visit.rating === i + 1
          return (
            <Pressable key={word} accessibilityRole="button" accessibilityLabel={t(word)} accessibilityState={{ selected: chosen }} onPress={() => rate(i + 1)}
              style={{ flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderRadius: 4, borderColor: C.ink, backgroundColor: chosen ? C.ink : C.paper }}>
              <Bold style={{ fontFamily: F.sign, fontSize: 22, color: chosen ? '#fff' : C.ink }}>{i + 1}</Bold>
            </Pressable>
          )
        })}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Body style={{ color: C.soft }}>{t(WORDS[0])}</Body><Body style={{ color: C.soft }}>{t(WORDS[4])}</Body></View>
      <View accessibilityLiveRegion="polite">{visit.rating && <Body>{t('Thank you. The hospital sees your score without your name.')}</Body>}</View>
      <ErrorText>{error}</ErrorText>
    </View>
  )
}

/** Lets family follow along. The link shows the token and stops, never a name. */
export function ShareVisit({ visit }: { visit: Visit }) {
  const [note, setNote] = useState('')
  const link = `${API_URL}/track/${visit.code}`
  async function share() {
    try {
      if (Platform.OS !== 'web') await Share.share({ message: `${t('Follow my hospital visit')}: ${link}` })
      else if (navigator.share) await navigator.share({ title: t('Follow my hospital visit'), url: link })
      else { await navigator.clipboard.writeText(link); setNote(t('Link copied. It works until midnight and never shows your name.')) }
    } catch (e) { if ((e as Error).name !== 'AbortError') setNote(t('Couldn’t share it. The link is {link}', { link })) }
  }
  return <View style={{ gap: 8 }}><Button kind="outline" onPress={share}>{t('Share with family')}</Button><View accessibilityLiveRegion="polite">{!!note && <Body>{note}</Body>}</View></View>
}
