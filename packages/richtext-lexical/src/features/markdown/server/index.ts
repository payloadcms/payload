import { createServerFeature } from '../../../utilities/createServerFeature.js'

/**
 * Converts plain text pasted into the editor from Markdown, using the Markdown transformers of the enabled features.
 * Pastes that carry HTML, Lexical content or files are left to the default paste handling.
 */
export const MarkdownFeature = createServerFeature({
  feature: {
    ClientFeature: '@payloadcms/richtext-lexical/client#MarkdownFeatureClient',
  },
  key: 'markdown',
})
