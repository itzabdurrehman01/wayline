// For the pages themselves. Clinical ones stay in English until the hospital turns their Urdu on.
import { drawing } from '../draw.ts'
import { CLINICAL, PAPERS, speaking } from '../say.ts'

export { Fragment, type JSX } from 'react/jsx-runtime'
export const { jsx, jsxs, jsxDEV } = drawing(() => speaking.on && !PAPERS.test(location.pathname) && (speaking.care || !CLINICAL.test(location.pathname)))
