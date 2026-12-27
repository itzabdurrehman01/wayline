// For the frame around every staff page.
import { drawing } from './draw.ts'
import { speaking } from './say.ts'

export { Fragment, type JSX } from 'react/jsx-runtime'
export const { jsx, jsxs, jsxDEV } = drawing(() => speaking.on)
