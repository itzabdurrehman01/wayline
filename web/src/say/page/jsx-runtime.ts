// For the pages themselves, which leave clinical ones in English.
import { drawing } from '../draw.ts'
import { CLINICAL, speaking } from '../say.ts'

export { Fragment, type JSX } from 'react/jsx-runtime'
export const { jsx, jsxs, jsxDEV } = drawing(() => speaking.on && !CLINICAL.test(location.pathname))
