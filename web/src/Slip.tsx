import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useHospital } from './ui.tsx'

export type SlipData = { token: string; code: string; queue: string; place: string }

/** A paper token. On screen it looks as it prints, on 72 mm receipt paper or a full page. */
export function Slip({ token, code, queue, place }: SlipData) {
  const hospital = useHospital()
  const [image, setImage] = useState('')
  const link = `${location.origin}/track/${code}`
  useEffect(() => { QRCode.toDataURL(link, { width: 360, margin: 1 }).then(setImage).catch(() => {}) }, [link])
  return (
    <article className="slip">
      <p>{hospital?.name || 'Wayline'}</p>
      <strong>{token}</strong>
      <p><b>{queue}</b><br />{place}</p>
      {image && <img src={image} alt="QR code to follow this token on a phone" />}
      <p>Scan to follow your place on your phone.</p>
      <small>{new Date().toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</small>
    </article>
  )
}

/** Prints only the slip on the page. */
export function printSlip() {
  document.body.classList.add('print-slip')
  window.addEventListener('afterprint', () => document.body.classList.remove('print-slip'), { once: true })
  print()
}
