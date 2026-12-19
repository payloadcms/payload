import type { Transform } from '../../types.js'

import { removeCallOption } from '../../utils/removeCallOption.js'

export const removeNestedDocsGenerateURL: Transform = {
  name: 'remove-nested-docs-generate-url',
  apply: ({ project }) => {
    const typeImportNotes = project
      .getSourceFiles()
      .filter((sourceFile) =>
        sourceFile
          .getImportDeclarations()
          .some(
            (importDeclaration) =>
              importDeclaration.getModuleSpecifierValue() ===
                '@payloadcms/plugin-nested-docs/types' &&
              importDeclaration
                .getNamedImports()
                .some((namedImport) => namedImport.getName() === 'GenerateURL'),
          ),
      )
      .map(
        (sourceFile) =>
          `${sourceFile.getFilePath()}: the \`GenerateURL\` type was removed from @payloadcms/plugin-nested-docs. Move its logic to \`generateFrontendURL\` on the collections.`,
      )

    const { filesChanged, filesWithSpread } = removeCallOption({
      callees: [{ name: 'nestedDocsPlugin', packageNames: ['@payloadcms/plugin-nested-docs'] }],
      optionName: 'generateURL',
      project,
      todoComment:
        '// TODO: nestedDocsPlugin no longer accepts generateURL. Breadcrumb URLs now come from generateFrontendURL on the collection: https://payloadcms.com/docs/plugins/nested-docs',
    })

    const notes = [
      ...typeImportNotes,
      ...filesWithSpread.map(
        (filePath) =>
          `${filePath}: nestedDocsPlugin options use a spread. If they include \`generateURL\`, remove it and add \`generateFrontendURL\` to the collections instead.`,
      ),
      ...filesChanged.map(
        (filePath) =>
          `${filePath}: removed \`generateURL\` from nestedDocsPlugin and left a TODO. Breadcrumb URLs now come from \`generateFrontendURL\` of the collection, which receives the doc with its breadcrumbs, so move the URL logic there.`,
      ),
    ]

    return { filesChanged, ...(notes.length > 0 ? { notes } : {}) }
  },
  description:
    'Remove the `generateURL` option from `nestedDocsPlugin` and leave a TODO comment in its place. Breadcrumb URLs now come from `generateFrontendURL` of the collection. Emits notes for each removal, for `GenerateURL` type imports and for options passed through a spread.',
}
