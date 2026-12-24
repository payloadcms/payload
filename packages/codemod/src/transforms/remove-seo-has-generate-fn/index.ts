import type { Transform } from '../../types.js'

import { removeCallOption } from '../../utils/removeCallOption.js'

export const removeSEOHasGenerateFn: Transform = {
  name: 'remove-seo-has-generate-fn',
  apply: ({ project }) => {
    const { filesChanged, filesWithSpread } = removeCallOption({
      callees: [{ name: 'PreviewField', packageNames: ['@payloadcms/plugin-seo/fields'] }],
      optionName: 'hasGenerateFn',
      project,
    })

    const notes = filesWithSpread.map(
      (filePath) =>
        `${filePath}: PreviewField options use a spread. If they include \`hasGenerateFn\`, remove it.`,
    )

    return { filesChanged, ...(notes.length > 0 ? { notes } : {}) }
  },
  description:
    'Remove the `hasGenerateFn` option from `PreviewField`. The search preview now shows the URL whenever the collection or global has `generateFrontendURL`.',
}
