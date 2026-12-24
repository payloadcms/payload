import type { ParameterDeclaration } from 'ts-morph'

import { Node, SyntaxKind } from 'ts-morph'

import type { Transform } from '../../types.js'

type Edit = {
  end: number
  start: number
  text: string
}

type PreviewFunction = {
  /** `admin.livePreview.url`, whose `locale` was a `Locale` object, unlike the string of `admin.preview` */
  isLivePreview: boolean
  parameter: ParameterDeclaration | undefined
}

export const migratePreviewURLArgs: Transform = {
  name: 'migrate-preview-url-args',
  apply: ({ project }) => {
    const filesChanged: string[] = []
    const notes: string[] = []

    for (const sourceFile of project.getSourceFiles()) {
      const filePath = sourceFile.getFilePath()
      const edits: Edit[] = []

      for (const node of sourceFile.getDescendants()) {
        const previewFunction = getPreviewFunction(node)

        if (!previewFunction?.parameter) {
          continue
        }

        const result = migrateParameter({
          isLivePreview: previewFunction.isLivePreview,
          parameter: previewFunction.parameter,
        })

        if (result === 'unsupported') {
          notes.push(
            `${filePath}:${node.getStartLineNumber()}: could not migrate \`locale\` or \`payload\` of ${previewFunction.isLivePreview ? '`livePreview.url`' : '`admin.preview`'}. Use \`req.locale\` (a string) and \`req.payload\` instead.`,
          )
          continue
        }

        edits.push(...result)
      }

      if (edits.length === 0) {
        continue
      }

      // Replace from the end so earlier positions stay valid.
      for (const { end, start, text } of edits.sort((a, b) => b.start - a.start)) {
        sourceFile.replaceText([start, end], text)
      }

      filesChanged.push(filePath)
    }

    return { filesChanged, ...(notes.length > 0 ? { notes } : {}) }
  },
  description:
    'Replace the removed `locale` and `payload` arguments of `admin.preview` and `admin.livePreview.url` with `req.locale` and `req.payload`. `locale.code` of `livePreview.url` becomes `req.locale`. Emits a note for each function it cannot migrate, such as one that reads `locale.label`.',
}

/**
 * Returns the parameter that held `locale` when the node is an inline `admin.preview`
 * or `admin.livePreview.url` function.
 */
const getPreviewFunction = (node: Node): PreviewFunction | undefined => {
  let name: string | undefined
  let fn: Node | undefined

  if (Node.isPropertyAssignment(node)) {
    name = node.getName()
    fn = node.getInitializer()
  } else if (Node.isMethodDeclaration(node)) {
    name = node.getName()
    fn = node
  }

  if (
    !fn ||
    !(Node.isArrowFunction(fn) || Node.isFunctionExpression(fn) || Node.isMethodDeclaration(fn))
  ) {
    return undefined
  }

  const parentProperty = node
    .getParentIfKind(SyntaxKind.ObjectLiteralExpression)
    ?.getParentIfKind(SyntaxKind.PropertyAssignment)
    ?.getName()

  if (name === 'preview' && parentProperty === 'admin') {
    return { isLivePreview: false, parameter: fn.getParameters()[1] }
  }

  if (name === 'url' && parentProperty === 'livePreview') {
    return { isLivePreview: true, parameter: fn.getParameters()[0] }
  }

  return undefined
}

const migrateParameter = ({
  isLivePreview,
  parameter,
}: {
  isLivePreview: boolean
  parameter: ParameterDeclaration
}): 'unsupported' | Edit[] => {
  const removedNames = isLivePreview ? ['locale', 'payload'] : ['locale']
  const nameNode = parameter.getNameNode()
  const fn = parameter.getParent()

  if (Node.isIdentifier(nameNode)) {
    return migrateArgsObject({ fn, isLivePreview, nameNode, removedNames })
  }

  if (!Node.isObjectBindingPattern(nameNode)) {
    return []
  }

  const elements = nameNode.getElements()
  const getPropertyName = (element: (typeof elements)[number]) =>
    element.getPropertyNameNode()?.getText() ?? element.getName()
  const removedElements = elements.filter((element) =>
    removedNames.includes(getPropertyName(element)),
  )

  if (removedElements.length === 0) {
    return []
  }

  const reqElement = elements.find((element) => getPropertyName(element) === 'req')
  const reqName = reqElement?.getName() ?? 'req'
  const edits: Edit[] = []

  for (const element of removedElements) {
    const elementName = element.getNameNode()

    if (
      !Node.isIdentifier(elementName) ||
      element.getInitializer() ||
      element.getDotDotDotToken()
    ) {
      return 'unsupported'
    }

    const isLocale = getPropertyName(element) === 'locale'
    const replacement = `${reqName}.${isLocale ? 'locale' : 'payload'}`
    const symbol = elementName.getSymbol()
    const references = fn
      .getDescendantsOfKind(SyntaxKind.Identifier)
      .filter((identifier) => identifier !== elementName && refersTo(identifier, symbol))

    for (const reference of references) {
      const parent = reference.getParent()

      if (isLivePreview && isLocale) {
        if (
          Node.isPropertyAccessExpression(parent) &&
          parent.getExpression() === reference &&
          parent.getName() === 'code'
        ) {
          edits.push({ end: parent.getEnd(), start: parent.getStart(), text: replacement })
          continue
        }

        return 'unsupported'
      }

      if (Node.isShorthandPropertyAssignment(parent)) {
        edits.push({
          end: parent.getEnd(),
          start: parent.getStart(),
          text: `${reference.getText()}: ${replacement}`,
        })
        continue
      }

      edits.push({ end: reference.getEnd(), start: reference.getStart(), text: replacement })
    }
  }

  const remainingElements = elements
    .filter((element) => !removedElements.includes(element))
    .map((element) => element.getText())

  if (!reqElement) {
    remainingElements.push('req')
  }

  edits.push({
    end: nameNode.getEnd(),
    start: nameNode.getStart(),
    text: `{ ${remainingElements.join(', ')} }`,
  })

  return edits
}

/** Migrates a parameter that is not destructured, such as `(args) => args.locale.code`. */
const migrateArgsObject = ({
  fn,
  isLivePreview,
  nameNode,
  removedNames,
}: {
  fn: Node
  isLivePreview: boolean
  nameNode: Node
  removedNames: string[]
}): 'unsupported' | Edit[] => {
  const symbol = nameNode.getSymbol()
  const edits: Edit[] = []
  const argsName = nameNode.getText()

  for (const identifier of fn.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (identifier === nameNode || !refersTo(identifier, symbol)) {
      continue
    }

    const access = identifier.getParent()

    if (!Node.isPropertyAccessExpression(access) || access.getExpression() !== identifier) {
      // The whole args object is used, e.g. destructured or passed on, so its `locale` can't be traced.
      if (!Node.isPropertyAccessExpression(access)) {
        return 'unsupported'
      }

      continue
    }

    const propertyName = access.getName()

    if (!removedNames.includes(propertyName)) {
      continue
    }

    if (propertyName === 'payload') {
      edits.push({
        end: access.getEnd(),
        start: access.getStart(),
        text: `${argsName}.req.payload`,
      })
      continue
    }

    if (!isLivePreview) {
      edits.push({ end: access.getEnd(), start: access.getStart(), text: `${argsName}.req.locale` })
      continue
    }

    const codeAccess = access.getParent()

    if (
      !Node.isPropertyAccessExpression(codeAccess) ||
      codeAccess.getExpression() !== access ||
      codeAccess.getName() !== 'code'
    ) {
      return 'unsupported'
    }

    edits.push({
      end: codeAccess.getEnd(),
      start: codeAccess.getStart(),
      text: `${argsName}.req.locale`,
    })
  }

  return edits
}

/** In `{ locale }`, the identifier's own symbol is the property, so compare its value symbol instead. */
const refersTo = (identifier: Node, symbol: ReturnType<Node['getSymbol']>): boolean => {
  const parent = identifier.getParent()

  if (Node.isShorthandPropertyAssignment(parent)) {
    return parent.getValueSymbol() === symbol
  }

  return identifier.getSymbol() === symbol
}
