import type { Transform } from '../../types.js'

import { removeCallOption } from '../../utils/removeCallOption.js'

export const removeSEOGenerateURL: Transform = {
  name: 'remove-seo-generate-url',
  apply: ({ project }) => {
    const typeImportNotes = project
      .getSourceFiles()
      .filter((sourceFile) =>
        sourceFile
          .getImportDeclarations()
          .some(
            (importDeclaration) =>
              importDeclaration.getModuleSpecifierValue() === '@payloadcms/plugin-seo/types' &&
              importDeclaration
                .getNamedImports()
                .some((namedImport) => namedImport.getName() === 'GenerateURL'),
          ),
      )
      .map(
        (sourceFile) =>
          `${sourceFile.getFilePath()}: the \`GenerateURL\` type was removed from @payloadcms/plugin-seo. Move its logic to \`generateFrontendURL\` on the collections and globals.`,
      )

    const { filesChanged, filesWithSpread } = removeCallOption({
      callees: [{ name: 'seoPlugin', packageNames: ['@payloadcms/plugin-seo'] }],
      optionName: 'generateURL',
      project,
      todoComment:
        '// TODO: seoPlugin no longer accepts generateURL. Add generateFrontendURL to your collections and globals instead: https://payloadcms.com/docs/configuration/collections#frontend-url',
    })

    const notes = [
      ...typeImportNotes,
      ...filesWithSpread.map(
        (filePath) =>
          `${filePath}: seoPlugin options use a spread. If they include \`generateURL\`, remove it and add \`generateFrontendURL\` to the collections and globals instead.`,
      ),
      ...filesChanged.map(
        (filePath) =>
          `${filePath}: removed \`generateURL\` from seoPlugin and left a TODO. The search preview now uses \`generateFrontendURL\` of the collection or global, so move the URL logic there.`,
      ),
    ]

    return { filesChanged, ...(notes.length > 0 ? { notes } : {}) }
  },
  description:
    'Remove the `generateURL` option from `seoPlugin` and leave a TODO comment in its place. The search preview now uses `generateFrontendURL` of the collection or global. Emits notes for each removal, for `GenerateURL` type imports and for options passed through a spread.',
}
