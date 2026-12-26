import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { api, type Board } from './api.ts'

export function Poster() {
  const { id } = useParams()
  const [poster, setPoster] = useState<{ board: Board; image: string } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([api<Board>(`/staff/queues/${id}`), api<{ code: string }>(`/staff/queues/${id}/qr`)])
      .then(async ([board, { code }]) => setPoster({ board, image: await QRCode.toDataURL(code, { width: 640, margin: 1 }) }))
      .catch((e) => setError(e.message))
  }, [id])
  if (!poster) return <p>{error || 'Loading…'}</p>
  return (
    <article className="poster" style={{ '--line': poster.board.color } as React.CSSProperties}>
      <h1>{poster.board.name}</h1>
      <p>{poster.board.department}, {poster.board.location.toLowerCase()}</p>
      <img src={poster.image} alt={`QR code to check in for ${poster.board.name}`} />
      <p><strong>Scan with the Wayline app to check in.</strong></p>
      <button className="primary no-print" onClick={() => print()}>Print poster</button>
    </article>
  )
}
