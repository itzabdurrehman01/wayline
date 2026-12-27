import { Link } from 'react-router'
import { t } from '../../../mobile/src/lib/language.ts'
import { VideoCall } from '../VideoCall.tsx'
import { headline, Loading, Page, Empty } from './parts.tsx'
import { useSession } from './session.tsx'

/** Stays the same from waiting to being seen, so the patient can open it once and leave it open. */
export function VideoVisit() {
  const { visit, demo } = useSession(), step = visit?.active?.byVideo ? visit.active : null
  const open = step?.status === 'called' || step?.status === 'serving'
  return (
    <Page title={t('Video visit')} about={step && t(step.queue)}>
      {visit === undefined ? <Loading /> : !step ? <Empty title={t('No video visit is open.')}><p>{t('When the doctor finishes, the visit appears in your health record.')}</p><Link className="button primary" to="/my">{t('Home')}</Link></Empty>
        : open ? <VideoCall ticketId={step.id} who="patient" name={t(step.queue)} say={t} />
        : <section className="my-panel lined"><h2>{headline(step)[0]}</h2><p>{headline(step)[1]}</p></section>}
      {step && <p className="muted">{t('Sound and picture go straight between you and the doctor. Nothing is recorded.')}</p>}
      {step && demo && <p className="my-demo"><span>{t('To see the other side, open the doctor’s portal in another window. The sample doctor doesn’t appear on camera.')}</span></p>}
    </Page>
  )
}
