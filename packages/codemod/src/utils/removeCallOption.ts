import type { Project } from 'ts-morph'

import { Node, SyntaxKind } from 'ts-morph'

type Callee = {
  /** Exported name of the function, e.g. `LinkJSXConverter` */
  name: string
  /** Packages the function can be imported from */
  packageNames: string[]
}

type RemoveCallOptionArgs = {
  callees: Callee[]
  /** Option to remove from the inline options object passed as the first argument */
  optionName: string
  project: Project
  /** Comment left in place of the removed option. When omitted, the option is removed without one. */
  todoComment?: string
}

type RemoveCallOptionResult = {
  filesChanged: string[]
  /** Files where the options object uses a spread, so the option may be hidden in it */
  filesWithSpread: string[]
}

/**
 * Removes an option from the inline options object of calls to imported functions.
 * Handles aliased imports.
 */
export const removeCallOption = ({
  callees,
  optionName,
  project,
  todoComment,
}: RemoveCallOptionArgs): RemoveCallOptionResult => {
  const filesChanged: string[] = []
  const filesWithSpread = new Set<string>()

  for (const sourceFile of project.getSourceFiles()) {
    const filePath = sourceFile.getFilePath()
    const optionProperties: Node[] = []

    for (const importDeclaration of sourceFile.getImportDeclarations()) {
      const moduleSpecifier = importDeclaration.getModuleSpecifierValue()

      for (const namedImport of importDeclaration.getNamedImports()) {
        const isCallee = callees.some(
          (callee) =>
            callee.name === namedImport.getName() && callee.packageNames.includes(moduleSpecifier),
        )

        if (!isCallee) {
          continue
        }

        const localName = namedImport.getAliasNode() ?? namedImport.getNameNode()

        // Always an Identifier in valid code: a string-literal import name requires an alias.
        if (!Node.isIdentifier(localName)) {
          continue
        }

        for (const reference of localName.findReferencesAsNodes()) {
          const call = reference.getParentIfKind(SyntaxKind.CallExpression)

          if (!call || call.getExpression() !== reference) {
            continue
          }

          const [options] = call.getArguments()

          if (!options || !Node.isObjectLiteralExpression(options)) {
            continue
          }

          const optionProperty = options.getProperty(optionName)

          if (optionProperty) {
            optionProperties.push(optionProperty)
          } else if (
            options.getProperties().some((property) => Node.isSpreadAssignment(property))
          ) {
            filesWithSpread.add(filePath)
          }
        }
      }
    }

    if (optionProperties.length === 0) {
      continue
    }

    if (todoComment) {
      const fullText = sourceFile.getFullText()
      const ranges = optionProperties.map((optionProperty) => {
        const trailingComma = optionProperty.getNextSiblingIfKind(SyntaxKind.CommaToken)
        const start = optionProperty.getStart()
        const end = trailingComma?.getEnd() ?? optionProperty.getEnd()
        const lineEnd = fullText.indexOf('\n', end)
        const hasCodeAfter = fullText.slice(end, lineEnd === -1 ? undefined : lineEnd).trim() !== ''

        if (!hasCodeAfter) {
          return { end, start, text: todoComment }
        }

        // A line comment would swallow the code after it, so move it and that code to their own lines.
        const lineStart = fullText.lastIndexOf('\n', start - 1) + 1
        const indent = /^\s*/.exec(fullText.slice(lineStart))?.[0] ?? ''
        let paddedStart = start
        let paddedEnd = end

        while (fullText[paddedStart - 1] === ' ') {
          paddedStart--
        }

        while (fullText[paddedEnd] === ' ') {
          paddedEnd++
        }

        return {
          end: paddedEnd,
          start: paddedStart,
          text: `\n${indent}  ${todoComment}\n${indent}`,
        }
      })

      // Replace from the end so earlier positions stay valid.
      for (const { end, start, text } of ranges.sort((a, b) => b.start - a.start)) {
        sourceFile.replaceText([start, end], text)
      }
    } else {
      for (const optionProperty of optionProperties) {
        if (
          Node.isPropertyAssignment(optionProperty) ||
          Node.isShorthandPropertyAssignment(optionProperty)
        ) {
          optionProperty.remove()
        }
      }
    }

    filesChanged.push(filePath)
  }

  return { filesChanged, filesWithSpread: Array.from(filesWithSpread) }
}
