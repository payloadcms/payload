import type {
  ObjectLiteralElementLike,
  ObjectLiteralExpression,
  SourceFile,
  TypeNode,
} from 'ts-morph'

import { Node, SyntaxKind } from 'ts-morph'

import type { Transform } from '../../types.js'

const LEGACY_PRESETS = new Set(['folders', 'tags'])
const LEGACY_TYPES = new Set(['FoldersConfig', 'TagsConfig'])

export const migrateHierarchyPresets: Transform = {
  name: 'migrate-hierarchy-presets',
  apply: ({ project }) => {
    const filesChanged: string[] = []
    const notes: string[] = []

    for (const file of project.getSourceFiles()) {
      const before = file.getFullText()

      const collections = file
        .getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)
        .filter((object) => isCollectionObject({ object }))
        .reverse()
      for (const object of collections) {
        migrateCollection({ notes, object })
      }

      migrateTypes({ file })

      if (file.getFullText() !== before) {
        filesChanged.push(file.getFilePath())
      }
    }

    return notes.length > 0 ? { filesChanged, notes } : { filesChanged }
  },
  description:
    'Move v4 prerelease folder and tag presets to hierarchy.preset (explicit invocation only).',
}

function unwrap({ node }: { node: Node }): Node {
  while (
    Node.isParenthesizedExpression(node) ||
    Node.isAsExpression(node) ||
    Node.isSatisfiesExpression(node)
  ) {
    node = node.getExpression()
  }
  return node
}

function isPayloadNamespace({ node }: { node: Node }): boolean {
  return (
    Node.isIdentifier(node) &&
    !!node
      .getSymbol()
      ?.getDeclarations()
      .some(
        (declaration) =>
          Node.isNamespaceImport(declaration) &&
          declaration
            .getFirstAncestorByKind(SyntaxKind.ImportDeclaration)
            ?.getModuleSpecifierValue() === 'payload',
      )
  )
}

function isPayloadReference({ name, node }: { name: string; node: Node }): boolean {
  if (Node.isIdentifier(node)) {
    return !!node
      .getSymbol()
      ?.getDeclarations()
      .some(
        (declaration) =>
          Node.isImportSpecifier(declaration) &&
          declaration.getName() === name &&
          declaration.getImportDeclaration().getModuleSpecifierValue() === 'payload',
      )
  }

  if (Node.isPropertyAccessExpression(node)) {
    return node.getName() === name && isPayloadNamespace({ node: node.getExpression() })
  }

  return (
    Node.isQualifiedName(node) &&
    node.getRight().getText() === name &&
    isPayloadNamespace({ node: node.getLeft() })
  )
}

function isCollectionType({ type }: { type: TypeNode | undefined }): boolean {
  return (
    !!type &&
    Node.isTypeReference(type) &&
    isPayloadReference({ name: 'CollectionConfig', node: type.getTypeName() })
  )
}

function isCollectionArrayType({ type }: { type: TypeNode | undefined }): boolean {
  if (type && Node.isTypeOperatorTypeNode(type)) {
    return isCollectionArrayType({ type: type.getTypeNode() })
  }
  if (type && Node.isArrayTypeNode(type)) {
    return isCollectionType({ type: type.getElementTypeNode() })
  }
  return (
    !!type &&
    Node.isTypeReference(type) &&
    ['Array', 'ReadonlyArray'].includes(type.getTypeName().getText()) &&
    isCollectionType({ type: type.getTypeArguments()[0] })
  )
}

function isCollectionObject({ object }: { object: ObjectLiteralExpression }): boolean {
  let value: Node = object
  let parent = value.getParent()

  while (
    parent &&
    ((Node.isConditionalExpression(parent) &&
      (parent.getWhenTrue() === value || parent.getWhenFalse() === value)) ||
      Node.isParenthesizedExpression(parent) ||
      Node.isAsExpression(parent) ||
      Node.isSatisfiesExpression(parent))
  ) {
    if (
      (Node.isAsExpression(parent) || Node.isSatisfiesExpression(parent)) &&
      isCollectionType({ type: parent.getTypeNode() })
    ) {
      return true
    }
    value = parent
    parent = value.getParent()
  }

  if (parent && Node.isVariableDeclaration(parent)) {
    return isCollectionType({ type: parent.getTypeNode() })
  }

  const fn =
    parent && Node.isReturnStatement(parent)
      ? parent.getFirstAncestor((node) => Node.isFunctionLikeDeclaration(node))
      : parent
  if (
    fn &&
    Node.isFunctionLikeDeclaration(fn) &&
    isCollectionType({ type: fn.getReturnTypeNode() })
  ) {
    return true
  }

  if (!parent || !Node.isArrayLiteralExpression(parent)) {
    return false
  }
  let array: Node = parent
  let arrayParent = array.getParent()
  while (
    arrayParent &&
    (Node.isParenthesizedExpression(arrayParent) ||
      Node.isAsExpression(arrayParent) ||
      Node.isSatisfiesExpression(arrayParent))
  ) {
    if (
      !Node.isParenthesizedExpression(arrayParent) &&
      isCollectionArrayType({ type: arrayParent.getTypeNode() })
    ) {
      return true
    }
    array = arrayParent
    arrayParent = array.getParent()
  }
  if (arrayParent && Node.isVariableDeclaration(arrayParent)) {
    return isCollectionArrayType({ type: arrayParent.getTypeNode() })
  }
  if (
    !arrayParent ||
    !Node.isPropertyAssignment(arrayParent) ||
    propertyName({ property: arrayParent }) !== 'collections'
  ) {
    return false
  }
  let config: Node = arrayParent.getParent()
  while (
    config.getParent() &&
    (Node.isParenthesizedExpression(config.getParent()) ||
      Node.isAsExpression(config.getParent()) ||
      Node.isSatisfiesExpression(config.getParent()))
  ) {
    config = config.getParentOrThrow()
  }
  const call = config.getParent()
  return (
    !!call &&
    Node.isCallExpression(call) &&
    isPayloadReference({ name: 'buildConfig', node: call.getExpression() })
  )
}

function propertyName({ property }: { property: ObjectLiteralElementLike }): string | undefined {
  if (Node.isSpreadAssignment(property)) {
    return undefined
  }
  const name = property.getNameNode()
  if (Node.isComputedPropertyName(name)) {
    const expression = unwrap({ node: name.getExpression() })
    return Node.isStringLiteral(expression) || Node.isNoSubstitutionTemplateLiteral(expression)
      ? expression.getLiteralText()
      : undefined
  }
  return Node.isStringLiteral(name) ? name.getLiteralText() : name.getText()
}

function migrateCollection({
  notes,
  object,
}: {
  notes: string[]
  object: ObjectLiteralExpression
}): void {
  const properties = object.getProperties()
  const legacy = properties.filter((property) =>
    LEGACY_PRESETS.has(propertyName({ property }) ?? ''),
  )
  if (legacy.length === 0) {
    return
  }

  const disabled = legacy.filter((property) => {
    const initializer = Node.isPropertyAssignment(property) ? property.getInitializer() : undefined
    return !!initializer && unwrap({ node: initializer }).getKind() === SyntaxKind.FalseKeyword
  })
  const active = legacy.filter((property) => !disabled.includes(property))
  const duplicate =
    new Set(legacy.map((property) => propertyName({ property }))).size !== legacy.length

  if (
    duplicate ||
    properties.some(Node.isSpreadAssignment) ||
    properties.some(
      (property) => !Node.isSpreadAssignment(property) && propertyName({ property }) === undefined,
    ) ||
    (active.length > 0 &&
      (active.length > 1 ||
        properties.some((property) => propertyName({ property }) === 'hierarchy')))
  ) {
    notes.push(
      `${object.getSourceFile().getFilePath()}:${object.getStartLineNumber()}: conflicting or spread collection config; migrate folders/tags to hierarchy.preset manually.`,
    )
    return
  }

  const property = active[0]
  if (property) {
    const initializer = Node.isPropertyAssignment(property) ? property.getInitializer() : undefined
    const options = initializer ? unwrap({ node: initializer }) : undefined

    if (
      !Node.isPropertyAssignment(property) ||
      !options ||
      (options.getKind() !== SyntaxKind.TrueKeyword && !Node.isObjectLiteralExpression(options)) ||
      (Node.isObjectLiteralExpression(options) &&
        (options !== initializer ||
          options.getProperties().some((property) => propertyName({ property }) === 'preset')))
    ) {
      notes.push(
        `${object.getSourceFile().getFilePath()}:${object.getStartLineNumber()}: dynamic folders/tags config; migrate it to hierarchy.preset manually.`,
      )
      return
    }

    const preset = propertyName({ property })!
    property.getNameNode().replaceWithText('hierarchy')
    if (Node.isObjectLiteralExpression(options)) {
      // Keep the discriminator after spreads so shared options cannot overwrite it.
      options.addPropertyAssignment({ name: 'preset', initializer: `'${preset}'` })
    } else if (Node.isPropertyAssignment(property)) {
      property.setInitializer(`{ preset: '${preset}' }`)
    }
  }

  if (disabled.length > 0) {
    removeDisabledProperties({ disabled, object })
  }
}

function removeDisabledProperties({
  disabled,
  object,
}: {
  disabled: ObjectLiteralElementLike[]
  object: ObjectLiteralExpression
}): void {
  // Node.remove() can consume a preceding property's trailing comment. Remove
  // only the disabled member, its comma and otherwise empty line instead.
  const text = object.getText()
  const offset = object.getStart()
  const ranges: { end: number; start: number }[] = []
  for (const property of disabled) {
    let start = property.getStart() - offset
    let end = property.getEnd() - offset
    const nextComma = property.getNextSiblingIfKind(SyntaxKind.CommaToken)
    if (nextComma) {
      end = nextComma.getEnd() - offset
    } else {
      const previousComma = property.getPreviousSiblingIfKind(SyntaxKind.CommaToken)
      if (previousComma) {
        ranges.push({
          end: previousComma.getEnd() - offset,
          start: previousComma.getStart() - offset,
        })
      }
    }
    const lineStart = text.lastIndexOf('\n', start - 1) + 1
    if (text.slice(lineStart, start).trim() === '') {
      start = lineStart
    }
    const lineEnd = text.indexOf('\n', end)
    if (lineEnd >= 0 && text.slice(end, lineEnd).trim() === '') {
      end = lineEnd + 1
    }
    ranges.push({ end, start })
  }
  const merged: typeof ranges = []
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1)
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end)
    } else {
      merged.push(range)
    }
  }
  let result = text
  for (const { end, start } of merged.reverse()) {
    result = result.slice(0, start) + result.slice(end)
  }
  object.replaceWithText(result)
}

function migrateTypes({ file }: { file: SourceFile }): void {
  for (const declaration of [...file.getImportDeclarations(), ...file.getExportDeclarations()]) {
    if (declaration.getModuleSpecifierValue() !== 'payload') {
      continue
    }
    const specifiers = Node.isImportDeclaration(declaration)
      ? declaration.getNamedImports()
      : declaration.getNamedExports()
    for (const specifier of specifiers) {
      const name = specifier.getName()
      if (LEGACY_TYPES.has(name)) {
        specifier.setName('HierarchyConfig')
        if (!specifier.getAliasNode()) {
          specifier.setAlias(name)
        }
      }
    }
  }

  for (const qualified of file.getDescendantsOfKind(SyntaxKind.QualifiedName)) {
    if (
      LEGACY_TYPES.has(qualified.getRight().getText()) &&
      isPayloadNamespace({ node: qualified.getLeft() })
    ) {
      qualified.getRight().replaceWithText('HierarchyConfig')
    }
  }

  for (const access of file.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
    if (
      LEGACY_TYPES.has(access.getName()) &&
      isPayloadNamespace({ node: access.getExpression() })
    ) {
      access.getNameNode().replaceWithText('HierarchyConfig')
    }
  }

  for (const type of file.getDescendantsOfKind(SyntaxKind.ImportType)) {
    const argument = type.getArgument()
    const qualifier = type.getQualifier()
    if (
      Node.isLiteralTypeNode(argument) &&
      argument
        .getLiteral()
        .getText()
        .replace(/^['"]|['"]$/g, '') === 'payload' &&
      qualifier &&
      Node.isIdentifier(qualifier) &&
      LEGACY_TYPES.has(qualifier.getText())
    ) {
      qualifier.replaceWithText('HierarchyConfig')
    }
  }
}
