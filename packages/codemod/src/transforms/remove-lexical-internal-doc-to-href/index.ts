import type { Transform } from '../../types.js'

import { removeCallOption } from '../../utils/removeCallOption.js'

export const removeLexicalInternalDocToHref: Transform = {
  name: 'remove-lexical-internal-doc-to-href',
  apply: ({ project }) => {
    const { filesChanged, filesWithSpread } = removeCallOption({
      callees: [
        { name: 'LinkFeature', packageNames: ['@payloadcms/richtext-lexical'] },
        { name: 'LinkJSXConverter', packageNames: ['@payloadcms/richtext-lexical/react'] },
        { name: 'LinkHTMLConverter', packageNames: ['@payloadcms/richtext-lexical/html'] },
        {
          name: 'LinkHTMLConverterAsync',
          packageNames: ['@payloadcms/richtext-lexical/html-async'],
        },
      ],
      optionName: 'internalDocToHref',
      project,
      todoComment:
        '// TODO: internalDocToHref was removed. Internal links now use generateFrontendURL of the linked collection: https://payloadcms.com/docs/configuration/collections#frontend-url',
    })

    const notes = [
      ...filesChanged.map(
        (filePath) =>
          `${filePath}: removed \`internalDocToHref\` and left a TODO. Add \`generateFrontendURL\` to the linked collections instead, and remove the converter if it no longer has options.`,
      ),
      ...filesWithSpread.map(
        (filePath) =>
          `${filePath}: Lexical link options use a spread. If they include \`internalDocToHref\`, remove it and add \`generateFrontendURL\` to the linked collections instead.`,
      ),
    ]

    return { filesChanged, ...(notes.length > 0 ? { notes } : {}) }
  },
  description:
    'Remove the `internalDocToHref` option from `LinkFeature`, `LinkJSXConverter`, `LinkHTMLConverter` and `LinkHTMLConverterAsync`, leaving a TODO comment in its place. Internal links now use `generateFrontendURL` of the linked collection.',
}
