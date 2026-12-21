'use client'

import { createClientFeature } from '../../../utilities/createClientFeature.js'
import { MarkdownPastePlugin } from './paste/MarkdownPastePlugin.js'

export const MarkdownFeatureClient = createClientFeature({
  plugins: [
    {
      Component: MarkdownPastePlugin,
      position: 'normal',
    },
  ],
})
