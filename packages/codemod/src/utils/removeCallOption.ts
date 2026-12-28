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

    const localNames = new Set<string>()

    for (const importDeclaration of sourceFile.getImportDeclarations()) {
      const moduleSpecifier = importDeclaration.getModuleSpecifierValue()

      for (const namedImport of importDeclaration.getNamedImports()) {
        const isCallee = callees.some(
          (callee) =>
            callee.name === namedImport.getName() && callee.packageNames.includes(moduleSpecifier),
        )

        if (isCallee) {
          localNames.add((namedImport.getAliasNode() ?? namedImport.getNameNode()).getText())
        }
      }
    }

    if (localNames.size === 0) {
      continue
    }

    for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const expression = call.getExpression()

      if (!Node.isIdentifier(expression) || !localNames.has(expression.getText())) {
        continue
      }

      const [options] = call.getArguments()

      if (!options || !Node.isObjectLiteralExpression(options)) {
        continue
      }

      const optionProperty = options.getProperty(optionName)

      if (optionProperty) {
        optionProperties.push(optionProperty)
      } else if (options.getProperties().some((property) => Node.isSpreadAssignment(property))) {
        filesWithSpread.add(filePath)
      }
    }

    if (optionProperties.length === 0) {
      continue
    }

    const fullText = sourceFile.getFullText()
    const replacements = optionProperties.map((optionProperty) =>
      getReplacement({ fullText, optionProperty, todoComment }),
    )

    // Replace from the end so earlier positions stay valid.
    for (const { end, start, text } of replacements.sort((a, b) => b.start - a.start)) {
      sourceFile.replaceText([start, end], text)
    }

    filesChanged.push(filePath)
  }

  return { filesChanged, filesWithSpread: Array.from(filesWithSpread) }
}

const getReplacement = ({
  fullText,
  optionProperty,
  todoComment,
}: {
  fullText: string
  optionProperty: Node
  todoComment?: string
}): { end: number; start: number; text: string } => {
  const trailingComma = optionProperty.getNextSiblingIfKind(SyntaxKind.CommaToken)
  const start = optionProperty.getStart()
  const end = trailingComma?.getEnd() ?? optionProperty.getEnd()
  const lineStart = fullText.lastIndexOf('\n', start - 1) + 1
  const lineEndIndex = fullText.indexOf('\n', end)
  const lineEnd = lineEndIndex === -1 ? fullText.length : lineEndIndex
  const hasCodeBefore = fullText.slice(lineStart, start).trim() !== ''
  const hasCodeAfter = fullText.slice(end, lineEnd).trim() !== ''

  if (!hasCodeBefore && !hasCodeAfter) {
    return todoComment
      ? { end, start, text: todoComment }
      : { end: Math.min(lineEnd + 1, fullText.length), start: lineStart, text: '' }
  }

  let paddedStart = start
  let paddedEnd = end

  while (fullText[paddedStart - 1] === ' ') {
    paddedStart--
  }

  while (fullText[paddedEnd] === ' ') {
    paddedEnd++
  }

  if (todoComment) {
    // A line comment would swallow the code after it, so move it and that code to their own lines.
    const indent = /^\s*/.exec(fullText.slice(lineStart))?.[0] ?? ''

    return { end: paddedEnd, start: paddedStart, text: `\n${indent}  ${todoComment}\n${indent}` }
  }

  if (trailingComma) {
    return { end: paddedEnd, start, text: '' }
  }

  const previousComma = optionProperty.getPreviousSiblingIfKind(SyntaxKind.CommaToken)

  if (previousComma) {
    return { end, start: previousComma.getStart(), text: '' }
  }

  return { end: paddedEnd, start: paddedStart, text: '' }
}
