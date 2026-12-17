import { Node, SyntaxKind } from 'ts-morph'

import type { Transform } from '../../types.js'

const TODO_COMMENT =
  '// TODO: seoPlugin no longer accepts generateURL. Add generateFrontendURL to your collections and globals instead: https://payloadcms.com/docs/configuration/collections#frontend-url'

export const removeSEOGenerateURL: Transform = {
  name: 'remove-seo-generate-url',
  apply: ({ project }) => {
    const filesChanged = new Set<string>()
    const notes: string[] = []

    for (const sourceFile of project.getSourceFiles()) {
      const filePath = sourceFile.getFilePath()
      const ranges: [number, number][] = []

      for (const importDeclaration of sourceFile.getImportDeclarations()) {
        const moduleSpecifier = importDeclaration.getModuleSpecifierValue()

        if (moduleSpecifier === '@payloadcms/plugin-seo/types') {
          const usesGenerateURLType = importDeclaration
            .getNamedImports()
            .some((namedImport) => namedImport.getName() === 'GenerateURL')

          if (usesGenerateURLType) {
            notes.push(
              `${filePath}: the \`GenerateURL\` type was removed from @payloadcms/plugin-seo. Move its logic to \`generateFrontendURL\` on the collections and globals.`,
            )
          }

          continue
        }

        if (moduleSpecifier !== '@payloadcms/plugin-seo') {
          continue
        }

        const seoPluginImport = importDeclaration
          .getNamedImports()
          .find((namedImport) => namedImport.getName() === 'seoPlugin')

        if (!seoPluginImport) {
          continue
        }

        const localSEOPluginName = seoPluginImport.getAliasNode() ?? seoPluginImport.getNameNode()

        // Always an Identifier in valid code: a string-literal import name requires an alias.
        if (!Node.isIdentifier(localSEOPluginName)) {
          continue
        }

        for (const reference of localSEOPluginName.findReferencesAsNodes()) {
          const call = reference.getParentIfKind(SyntaxKind.CallExpression)

          if (!call || call.getExpression() !== reference) {
            continue
          }

          const [options] = call.getArguments()

          if (!options || !Node.isObjectLiteralExpression(options)) {
            continue
          }

          const generateURLProperty = options.getProperty('generateURL')

          if (!generateURLProperty) {
            if (options.getProperties().some((property) => Node.isSpreadAssignment(property))) {
              notes.push(
                `${filePath}: seoPlugin options use a spread. If they include \`generateURL\`, remove it and add \`generateFrontendURL\` to the collections and globals instead.`,
              )
            }

            continue
          }

          const trailingComma = generateURLProperty.getNextSiblingIfKind(SyntaxKind.CommaToken)

          ranges.push([
            generateURLProperty.getStart(),
            trailingComma?.getEnd() ?? generateURLProperty.getEnd(),
          ])
        }
      }

      if (ranges.length === 0) {
        continue
      }

      // Replace from the end so earlier positions stay valid.
      for (const range of ranges.sort((a, b) => b[0] - a[0])) {
        sourceFile.replaceText(range, TODO_COMMENT)
      }

      filesChanged.add(filePath)
      notes.push(
        `${filePath}: removed \`generateURL\` from seoPlugin and left a TODO. The search preview now uses \`generateFrontendURL\` of the collection or global, so move the URL logic there.`,
      )
    }

    return { filesChanged: Array.from(filesChanged), ...(notes.length > 0 ? { notes } : {}) }
  },
  description:
    'Remove the `generateURL` option from `seoPlugin` and leave a TODO comment in its place. The search preview now uses `generateFrontendURL` of the collection or global. Emits notes for each removal, for `GenerateURL` type imports and for options passed through a spread.',
}
