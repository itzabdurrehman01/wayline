// For the parts about someone's care, wherever they're shown. English until the hospital turns their Urdu on.
import { drawing } from '../draw.ts'
import { PAPERS, speaking } from '../say.ts'

export { Fragment, type JSX } from 'react/jsx-runtime'
export const { jsx, jsxs, jsxDEV } = drawing(() => speaking.on && speaking.care && !PAPERS.test(location.pathname))
