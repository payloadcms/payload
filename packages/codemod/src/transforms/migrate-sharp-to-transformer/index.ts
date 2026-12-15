import type {
  Symbol as MorphSymbol,
  ObjectLiteralElementLike,
  ObjectLiteralExpression,
  SourceFile,
} from 'ts-morph'

import { Node, SymbolFlags, SyntaxKind } from 'ts-morph'

import type { Transform } from '../../types.js'

const TRANSFORMER_MODULE = '@payloadcms/transformer-sharp'
const TRANSFORMER_NAME = 'sharpTransformer'
const SHARP_UPLOAD_OPTIONS = [
  'constructorOptions',
  'formatOptions',
  'resizeOptions',
  'trimOptions',
  'withMetadata',
]
const NATIVE_VARIANT_OPTIONS = ['name', 'width', 'height', 'admin', 'generateImageName']
const NATIVE_FIT_OPTIONS = ['cover', 'contain']
const SHARP_FIT_OPTIONS = [...NATIVE_FIT_OPTIONS, 'fill', 'inside', 'outside']
const LEGACY_SHARP_VARIANT_OPTIONS = [
  'crop',
  'fastShrinkOnLoad',
  'formatOptions',
  'kernel',
  'trimOptions',
  'withoutEnlargement',
  'withoutReduction',
]
const SHARP_VARIANT_SHORTHANDS = ['format', 'onSmallerImage', 'quality']
const SHARP_VARIANT_OPTIONS = [
  ...LEGACY_SHARP_VARIANT_OPTIONS,
  ...SHARP_VARIANT_SHORTHANDS,
  'background',
  'fit',
  'position',
]

const findBuildConfigLocalNames = (file: SourceFile): Set<string> => {
  const localNames = new Set<string>()

  for (const importDecl of file.getImportDeclarations()) {
    if (importDecl.getModuleSpecifierValue() !== 'payload') {
      continue
    }
    for (const spec of importDecl.getNamedImports()) {
      if (spec.getName() === 'buildConfig') {
        localNames.add(spec.getAliasNode()?.getText() ?? spec.getName())
      }
    }
  }

  return localNames
}

type SharpTransformerBinding = {
  /** Whether `localName` is a value import of `sharpTransformer` from `@payloadcms/transformer-sharp`. */
  isImported: boolean
  /** The identifier `sharpTransformer` is (or will be) called through in this file. */
  localName: string
}

/**
 * Resolves the local binding of the imported `sharpTransformer`, honoring an alias such as
 * `import { sharpTransformer as st }`. When it isn't imported yet, picks a name no other
 * identifier in the file uses, so a local `sharpTransformer` function is never mistaken for it.
 */
function resolveSharpTransformerBinding(sourceFile: SourceFile): SharpTransformerBinding {
  const namedImports = sourceFile
    .getImportDeclarations()
    .filter((decl) => decl.getModuleSpecifierValue() === TRANSFORMER_MODULE && !decl.isTypeOnly())
    .flatMap((decl) => decl.getNamedImports())
    .filter((named) => named.getName() === TRANSFORMER_NAME && !named.isTypeOnly())

  const unaliasedImport = namedImports.find((named) => !named.getAliasNode())
  const aliasedImport = namedImports.find((named) => named.getAliasNode())

  if (unaliasedImport) {
    return { isImported: true, localName: TRANSFORMER_NAME }
  }

  if (aliasedImport) {
    return { isImported: true, localName: aliasedImport.getAliasNode()!.getText() }
  }

  const usedIdentifiers = new Set(
    sourceFile
      .getDescendantsOfKind(SyntaxKind.Identifier)
      .map((identifier) => identifier.getText()),
  )

  let localName = TRANSFORMER_NAME
  for (let suffix = 2; usedIdentifiers.has(localName); suffix++) {
    localName = `${TRANSFORMER_NAME}${suffix}`
  }

  return { isImported: false, localName }
}

function ensureSharpTransformerImport({
  localName,
  sourceFile,
}: {
  localName: string
  sourceFile: SourceFile
}): void {
  const namedImport =
    localName === TRANSFORMER_NAME ? TRANSFORMER_NAME : { name: TRANSFORMER_NAME, alias: localName }

  const existing = sourceFile
    .getImportDeclarations()
    .find((decl) => decl.getModuleSpecifierValue() === TRANSFORMER_MODULE && !decl.isTypeOnly())

  if (!existing) {
    const otherImports = sourceFile.getImportDeclarations()
    const fileOmitsSemicolonsOnImports =
      otherImports.length > 0 && otherImports.every((decl) => !decl.getText().endsWith(';'))

    const insertedImport = sourceFile.addImportDeclaration({
      moduleSpecifier: TRANSFORMER_MODULE,
      namedImports: [namedImport],
    })

    // ts-morph always appends a semicolon; strip it when the file's other imports don't use them.
    if (fileOmitsSemicolonsOnImports) {
      const insertedImportText = insertedImport.getText()
      if (insertedImportText.endsWith(';')) {
        insertedImport.replaceWithText(insertedImportText.slice(0, -1))
      }
    }

    return
  }

  const alreadyImported = existing
    .getNamedImports()
    .some(
      (named) =>
        named.getName() === TRANSFORMER_NAME &&
        !named.isTypeOnly() &&
        (named.getAliasNode()?.getText() ?? TRANSFORMER_NAME) === localName,
    )

  if (!alreadyImported) {
    existing.addNamedImport(namedImport)
  }
}

function isStringLiteralNode(node: Node): boolean {
  return Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)
}

/**
 * Follows a `collections` array element written as an identifier (usually an imported
 * collection, e.g. `import { Media } from './collections/Media'`) to the object literal it's
 * declared as, unwrapping `satisfies`/`as`/parentheses. Returns `undefined` for anything else,
 * such as a factory call.
 */
function resolveCollectionObject({
  expression,
}: {
  expression: Node
}): ObjectLiteralExpression | undefined {
  let current: Node | undefined = expression

  for (let depth = 0; current && depth < 5; depth++) {
    while (
      Node.isSatisfiesExpression(current) ||
      Node.isAsExpression(current) ||
      Node.isParenthesizedExpression(current)
    ) {
      current = current.getExpression()
    }

    if (Node.isObjectLiteralExpression(current)) {
      return current
    }

    if (!Node.isIdentifier(current)) {
      return undefined
    }

    const symbol: MorphSymbol | undefined = current.getSymbol()
    const declaration: Node | undefined = (
      symbol?.isAlias() ? symbol.getAliasedSymbol() : symbol
    )?.getDeclarations()[0]

    if (Node.isVariableDeclaration(declaration)) {
      current = declaration.getInitializer()
    } else if (Node.isExportAssignment(declaration)) {
      current = declaration.getExpression()
    } else {
      return undefined
    }
  }

  return undefined
}

function propertyValue({
  name,
  object,
}: {
  name: string
  object?: ObjectLiteralExpression
}): Node | undefined {
  const property = object?.getProperty(name)

  if (Node.isPropertyAssignment(property)) {
    return property.getInitializer()
  }

  if (Node.isShorthandPropertyAssignment(property)) {
    return property.getNameNode()
  }
}

function staticString(node?: Node): string | undefined {
  if (!node) {
    return undefined
  }
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return node.getLiteralValue()
  }
  const value = node.getType().getLiteralValue()
  return typeof value === 'string' ? value : undefined
}

function propertyName(property: ObjectLiteralElementLike): string | undefined {
  if (Node.isPropertyAssignment(property) || Node.isShorthandPropertyAssignment(property)) {
    return property.getName()
  }
}

function plainProperties(object: ObjectLiteralExpression): boolean {
  return object
    .getProperties()
    .every(
      (property) =>
        (Node.isPropertyAssignment(property) || Node.isShorthandPropertyAssignment(property)) &&
        !Node.isComputedPropertyName(property.getNameNode()),
    )
}

function isStaticValue(node?: Node): boolean {
  if (Node.isObjectLiteralExpression(node)) {
    return node
      .getProperties()
      .every(
        (property) =>
          Node.isPropertyAssignment(property) &&
          !Node.isComputedPropertyName(property.getNameNode()) &&
          isStaticValue(property.getInitializer()),
      )
  }

  if (Node.isArrayLiteralExpression(node)) {
    return node.getElements().every(isStaticValue)
  }

  return (
    Node.isNumericLiteral(node) ||
    Node.isStringLiteral(node) ||
    Node.isNoSubstitutionTemplateLiteral(node) ||
    Node.isTrueLiteral(node) ||
    Node.isFalseLiteral(node) ||
    Node.isNullLiteral(node)
  )
}

function getValueImport(node?: Node) {
  if (!Node.isIdentifier(node)) {
    return undefined
  }

  const shorthand = node.getParentIfKind(SyntaxKind.ShorthandPropertyAssignment)
  const declaration = (shorthand?.getValueSymbol() ?? node.getSymbol())?.getDeclarations()[0]

  if (Node.isImportSpecifier(declaration) && !declaration.isTypeOnly()) {
    const importDecl = declaration.getFirstAncestorByKindOrThrow(SyntaxKind.ImportDeclaration)
    if (!importDecl.isTypeOnly()) {
      return { declaration, moduleSpecifier: importDecl.getModuleSpecifierValue() }
    }
  }

  if (Node.isImportClause(declaration) && !declaration.isTypeOnly()) {
    const importDecl = declaration.getParentIfKindOrThrow(SyntaxKind.ImportDeclaration)
    return { declaration, moduleSpecifier: importDecl.getModuleSpecifierValue() }
  }
}

function transformerFactoryImport(stage: Node) {
  return getValueImport(stage.asKind(SyntaxKind.CallExpression)?.getExpression())
}

function sanitizeSizes({
  legacySharp,
  sizes,
}: {
  legacySharp: boolean
  sizes: Node
}):
  | { conflictingSize: string }
  | { imageSizes: string; overrides: string[] }
  | { unsupportedSize: string }
  | undefined {
  const elements = sizes.asKind(SyntaxKind.ArrayLiteralExpression)?.getElements()

  if (!elements?.every(Node.isObjectLiteralExpression)) {
    return undefined
  }

  // An authored fit alone does not identify the image provider.
  const hasLegacySharp =
    legacySharp ||
    elements.some((element) =>
      element
        .getProperties()
        .some((prop) => LEGACY_SHARP_VARIANT_OPTIONS.includes(propertyName(prop) ?? '')),
    )
  const native: string[] = []
  const overrides: string[] = []
  const seen = new Set<string>()

  for (const element of elements) {
    if (!plainProperties(element)) {
      return undefined
    }

    const name = staticString(propertyValue({ name: 'name', object: element }))
    if (!name || seen.has(name)) {
      return undefined
    }

    seen.add(name)
    const properties = element.getProperties()
    const keys = new Set(properties.map(propertyName))
    const fit = staticString(propertyValue({ name: 'fit', object: element }))
    const allowedFit = hasLegacySharp ? SHARP_FIT_OPTIONS : NATIVE_FIT_OPTIONS
    const extra = properties.filter((prop) => {
      const name = propertyName(prop) ?? ''
      return !NATIVE_VARIANT_OPTIONS.includes(name) && (name !== 'fit' || hasLegacySharp)
    })

    if (
      (fit && !allowedFit.includes(fit)) ||
      extra.some(
        (prop) => !hasLegacySharp || !SHARP_VARIANT_OPTIONS.includes(propertyName(prop) ?? ''),
      )
    ) {
      return { unsupportedSize: name }
    }

    if (
      (keys.has('onSmallerImage') && keys.has('withoutEnlargement')) ||
      ((keys.has('format') || keys.has('quality')) && keys.has('formatOptions')) ||
      // A size from the interim config may already use the unpadded meaning of contain.
      (keys.has('fit') &&
        (!fit || fit === 'contain') &&
        SHARP_VARIANT_SHORTHANDS.some((key) => keys.has(key)))
    ) {
      return { conflictingSize: name }
    }

    if (extra.length > 0) {
      const key =
        /^[A-Z_$][\w$]*$/i.test(name) && name !== '__proto__' ? name : `[${JSON.stringify(name)}]`
      overrides.push(`${key}: { ${extra.map((property) => property.getText()).join(', ')} }`)
      native.push(
        `{ ${properties
          .filter((property) => !extra.includes(property))
          .map((property) => property.getText())
          .join(', ')} }`,
      )
    } else {
      native.push(element.getText())
    }
  }

  return { imageSizes: overrides.length ? `[${native.join(', ')}]` : sizes.getText(), overrides }
}

type SharpOptions = {
  collections?: ObjectLiteralExpression
  dynamic?: Node
  options: ObjectLiteralElementLike[]
}

function readGlobalSharpOptions(call: Node): SharpOptions | undefined {
  const expression = call.asKind(SyntaxKind.CallExpression)
  if (!expression || expression.getArguments().length > 1) {
    return undefined
  }

  const args = expression.getArguments()[0]
  if (!args) {
    return { options: [] }
  }

  if (!Node.isObjectLiteralExpression(args) || !plainProperties(args)) {
    return undefined
  }

  const collectionsProperty = args.getProperty('collections')
  const collections = propertyValue({ name: 'collections', object: args })?.asKind(
    SyntaxKind.ObjectLiteralExpression,
  )
  if (collectionsProperty && (!collections || !plainProperties(collections))) {
    return undefined
  }

  return {
    collections,
    dynamic: propertyValue({ name: 'dynamic', object: args }),
    options: args
      .getProperties()
      .filter((property) => !['collections', 'dynamic'].includes(propertyName(property) ?? '')),
  }
}

function dynamicForCollection({
  slug,
  dynamic,
}: {
  dynamic?: Node
  slug?: string
}): string | undefined {
  if (!dynamic) {
    return ''
  }

  if (
    dynamic.getKind() === SyntaxKind.TrueKeyword ||
    dynamic.getKind() === SyntaxKind.FalseKeyword
  ) {
    return dynamic.getText()
  }

  if (!Node.isObjectLiteralExpression(dynamic) || !plainProperties(dynamic)) {
    return undefined
  }

  if (!dynamic.getProperty('collections')) {
    return dynamic.getText()
  }

  const slugs = propertyValue({ name: 'collections', object: dynamic })?.asKind(
    SyntaxKind.ArrayLiteralExpression,
  )
  if (!slug || !slugs || !slugs.getElements().every(isStringLiteralNode)) {
    return undefined
  }

  if (!slugs.getElements().some((element) => staticString(element) === slug)) {
    return ''
  }

  const options = dynamic
    .getProperties()
    .filter((property) => propertyName(property) !== 'collections')
  return options.length ? `{ ${options.map((property) => property.getText()).join(', ')} }` : 'true'
}

function crossFileSharpImport({
  collectionFile,
  sharp,
}: {
  collectionFile: SourceFile
  sharp: Node
}): (() => void) | undefined {
  const binding = sharp.asKind(SyntaxKind.Identifier)
  const imported = getValueImport(binding)

  if (
    !binding ||
    !Node.isImportClause(imported?.declaration) ||
    imported.declaration.getDefaultImport()?.getText() !== binding.getText() ||
    imported.moduleSpecifier.startsWith('.')
  ) {
    return undefined
  }

  const { moduleSpecifier } = imported
  const name = binding.getText()
  const existing = collectionFile.getImportDeclaration(
    (decl) =>
      decl.getModuleSpecifierValue() === moduleSpecifier &&
      decl.getDefaultImport()?.getText() === name,
  )

  if (existing) {
    return () => {}
  }
  if (
    collectionFile
      .getDescendantsOfKind(SyntaxKind.Identifier)
      .some((identifier) => identifier.getText() === name)
  ) {
    return undefined
  }

  return () => {
    collectionFile.addImportDeclaration({ defaultImport: name, moduleSpecifier })
  }
}

function migrateConfig({
  config,
  notes,
}: {
  config: ObjectLiteralExpression
  notes: string[]
}): void {
  const file = config.getSourceFile()
  const issue = (message: string) =>
    notes.push(`${file.getFilePath()}: ${message} Review this config manually.`)
  const globalUploadProperty = config.getProperty('upload')
  const globalUpload = propertyValue({ name: 'upload', object: config })?.asKind(
    SyntaxKind.ObjectLiteralExpression,
  )
  const topLevelSharp = propertyValue({ name: 'sharp', object: config })
  const collections = propertyValue({ name: 'collections', object: config })?.asKind(
    SyntaxKind.ArrayLiteralExpression,
  )
  const globalTransformersProperty = globalUpload?.getProperty('transformers')
  const globalTransformers = propertyValue({ name: 'transformers', object: globalUpload })?.asKind(
    SyntaxKind.ArrayLiteralExpression,
  )
  const hasLegacyGlobalConfig = !!(topLevelSharp || globalTransformersProperty)

  if (globalUploadProperty && (!globalUpload || !plainProperties(globalUpload))) {
    issue(
      'Global `upload` is not an inline object or contains a spread. Check it for `transformers`.',
    )
    return
  }
  if (!collections) {
    if (hasLegacyGlobalConfig || config.getProperty('collections')) {
      issue('`collections` is not an inline array.')
    }
    return
  }
  if (globalTransformersProperty && !globalTransformers) {
    issue('Global `upload.transformers` is not an inline array in a plain object.')
    return
  }

  const stages = globalTransformers?.getElements() ?? []
  const sharpCalls = stages.filter((stage) => {
    const factory = transformerFactoryImport(stage)
    return (
      factory?.moduleSpecifier === TRANSFORMER_MODULE &&
      Node.isImportSpecifier(factory.declaration) &&
      factory.declaration.getName() === TRANSFORMER_NAME
    )
  })
  const sharpCall = sharpCalls[0]
  const globalSharp = sharpCall && readGlobalSharpOptions(sharpCall)
  const otherStages = stages.filter((stage) => stage !== sharpCall)

  if (sharpCalls.length > 1 || (sharpCall && !globalSharp) || (topLevelSharp && sharpCall)) {
    issue('Global transformers contain conflicting Sharp calls or computed Sharp options.')
    return
  }

  const indirectStage = otherStages.find(
    (stage) =>
      !(Node.isObjectLiteralExpression(stage) && plainProperties(stage)) &&
      !transformerFactoryImport(stage),
  )
  if (indirectStage) {
    issue(
      `Global transformer stage \`${indirectStage.getText()}\` is indirect. Move it and update any legacy Sharp options at its declaration.`,
    )
    return
  }

  const apply: (() => void)[] = []
  let movedOtherStages = false
  const matchedSharpCollections = new Set<string>()

  for (const element of collections.getElements()) {
    const collection = resolveCollectionObject({ expression: element })
    if (!collection) {
      if (hasLegacyGlobalConfig) {
        issue(`Could not resolve collection \`${element.getText()}\` to an object literal.`)
        return
      }
      continue
    }

    if (hasLegacyGlobalConfig && collection.getProperties().some(Node.isSpreadAssignment)) {
      issue(`Collection \`${element.getText()}\` contains a spread that can set upload options.`)
      return
    }

    const uploadProperty = collection.getProperty('upload')
    const uploadValue = propertyValue({ name: 'upload', object: collection })
    const upload = uploadValue?.asKind(SyntaxKind.ObjectLiteralExpression)

    if (!uploadProperty || uploadValue?.getKind() === SyntaxKind.FalseKeyword) {
      continue
    }

    const slug = staticString(propertyValue({ name: 'slug', object: collection }))
    const label = slug ?? element.getText()
    const collectionFile = collection.getSourceFile()
    const isExternal = collectionFile !== file
    const settings =
      slug && globalSharp?.collections
        ? propertyValue({ name: slug, object: globalSharp.collections })?.asKind(
            SyntaxKind.ObjectLiteralExpression,
          )
        : undefined

    const movedOptions = SHARP_UPLOAD_OPTIONS.flatMap((name) => {
      const property = upload?.getProperty(name)
      return property ? [property] : []
    })
    const authoredSizes = upload?.getProperty('imageSizes')
    const existingLocalStages = upload?.getProperty('transformers')

    if (
      !hasLegacyGlobalConfig &&
      movedOptions.length === 0 &&
      (!authoredSizes || existingLocalStages)
    ) {
      continue
    }

    if (
      (settings && !plainProperties(settings)) ||
      (globalSharp?.collections && !slug) ||
      (!upload && uploadValue?.getKind() !== SyntaxKind.TrueKeyword) ||
      (upload && !plainProperties(upload))
    ) {
      issue(
        `Collection "${label}" in ${collectionFile.getFilePath()} has computed upload options or a spread.`,
      )
      return
    }

    if (settings && slug) {
      matchedSharpCollections.add(slug)
    }

    if (otherStages.length > 0) {
      if (movedOtherStages) {
        issue('Global transformer stages are shared by several collections.')
        return
      }
      movedOtherStages = true
    }

    if (existingLocalStages) {
      issue(
        `Collection "${label}" in ${collectionFile.getFilePath()} has existing transformers. Check their order when merging global stages or legacy Sharp options.`,
      )
      return
    }

    const sizes = authoredSizes
      ? propertyValue({ name: 'imageSizes', object: upload })
      : (propertyValue({ name: 'variants', object: settings }) ??
        propertyValue({ name: 'imageSizes', object: settings }))
    const dimensions =
      sizes &&
      sanitizeSizes({
        legacySharp: Boolean(topLevelSharp || sharpCall || movedOptions.length),
        sizes,
      })
    if (dimensions && 'conflictingSize' in dimensions) {
      issue(
        `Collection "${label}" has conflicting Sharp settings on image size "${dimensions.conflictingSize}". Choose which processing options to keep for that size.`,
      )
      return
    }
    if (dimensions && 'unsupportedSize' in dimensions) {
      issue(
        `Collection "${label}" has unsupported size options on "${dimensions.unsupportedSize}". Check the image provider before moving options out of imageSizes. Native fit accepts 'cover' and 'contain'.`,
      )
      return
    }
    const dynamic = dynamicForCollection({ slug, dynamic: globalSharp?.dynamic })

    if (
      (sizes && !dimensions) ||
      dynamic === undefined ||
      (authoredSizes && (settings?.getProperty('variants') || settings?.getProperty('imageSizes')))
    ) {
      issue(
        `Collection "${label}" in ${collectionFile.getFilePath()} has computed image sizes, unsupported size options, computed dynamic limits, or conflicting variant definitions.`,
      )
      return
    }

    const importSharp =
      isExternal && topLevelSharp
        ? crossFileSharpImport({ collectionFile, sharp: topLevelSharp })
        : undefined

    if (isExternal && topLevelSharp && !importSharp) {
      issue(
        `Collection "${label}" in ${collectionFile.getFilePath()} uses a custom Sharp dependency from another file.`,
      )
      return
    }

    // A separate collection initializer can run before the config's dependencies are available.
    const isInline = collection.getAncestors().includes(collections)
    if (
      !isInline &&
      (otherStages.length > 0 ||
        (settings && !isStaticValue(settings)) ||
        (globalSharp?.dynamic && !isStaticValue(globalSharp.dynamic)) ||
        globalSharp?.options.some(
          (property) =>
            !Node.isPropertyAssignment(property) || !isStaticValue(property.getInitializer()),
        ) ||
        (topLevelSharp && !getValueImport(topLevelSharp) && !isStaticValue(topLevelSharp)))
    ) {
      issue(
        `Moving global options or stages to collection "${label}" could change when or where they are evaluated. Define its transformers after their dependencies are available.`,
      )
      return
    }

    const needsSharp = Boolean(
      topLevelSharp || sharpCall || movedOptions.length || dimensions?.overrides.length,
    )
    if (authoredSizes && !needsSharp) {
      issue(
        `Collection "${label}" uses native image sizes. Verify its transformer or plugin provides an image provider, or add \`sharpTransformer()\` and review the size's fit settings if it previously used Sharp.`,
      )
      if (!hasLegacyGlobalConfig) {
        continue
      }
    }

    const localBinding = resolveSharpTransformerBinding(collectionFile)
    if (needsSharp && localBinding.isImported) {
      const declaration = collection
        .getSymbolsInScope(SymbolFlags.Value | SymbolFlags.Alias)
        .find((symbol) => symbol.getName() === localBinding.localName)
        ?.getDeclarations()[0]
      if (!Node.isImportSpecifier(declaration)) {
        issue(
          `The Sharp import is shadowed in collection "${label}". Use an unambiguous import for its transformer.`,
        )
        return
      }
    }
    const configOptions = new Map<string, string>()
    for (const prop of [...movedOptions, ...(settings?.getProperties() ?? [])]) {
      const name = propertyName(prop)
      if (name && SHARP_UPLOAD_OPTIONS.includes(name)) {
        configOptions.set(name, prop.getText())
      }
    }

    const options = [
      ...(globalSharp?.options.map((property) => property.getText()) ?? []),
      ...configOptions.values(),
    ]
    if (topLevelSharp) {
      options.push(
        topLevelSharp.getText() === 'sharp' ? 'sharp' : `sharp: ${topLevelSharp.getText()}`,
      )
    }
    if (dynamic) {
      options.push(`dynamic: ${dynamic}`)
    }
    if (dimensions?.overrides.length) {
      options.push(`variants: { ${dimensions.overrides.join(', ')} }`)
    }

    const sharpStage = `${localBinding.localName}(${options.length ? `{ ${options.join(', ')} }` : ''})`
    const newStages = stages.map((stage) => (stage === sharpCall ? sharpStage : stage.getText()))
    if (needsSharp && !sharpCall) {
      newStages.push(sharpStage)
    }

    const newUpload = new Map<string, string>()
    if (dimensions) {
      newUpload.set('imageSizes', dimensions.imageSizes)
    }
    for (const name of ['crop', 'focalPoint']) {
      const value = propertyValue({ name, object: settings })
      if (value) {
        newUpload.set(name, value.getText())
      }
    }
    if (newStages.length > 0) {
      newUpload.set('transformers', `[${newStages.join(', ')}]`)
    }

    apply.push(() => {
      for (const prop of movedOptions) {
        prop.remove()
      }

      if (upload) {
        for (const [name, initializer] of newUpload) {
          const previous = upload.getProperty(name)
          if (previous && Node.isPropertyAssignment(previous)) {
            if (previous.getInitializer()?.getText() !== initializer) {
              previous.setInitializer(initializer)
            }
          } else if (previous) {
            previous.replaceWithText(`${name}: ${initializer}`)
          } else {
            upload.addPropertyAssignment({ name, initializer })
          }
        }
      } else if (Node.isPropertyAssignment(uploadProperty)) {
        uploadProperty.setInitializer(
          `{ ${[...newUpload].map(([name, value]) => `${name}: ${value}`).join(', ')} }`,
        )
      }

      if (needsSharp) {
        importSharp?.()
        ensureSharpTransformerImport({
          localName: localBinding.localName,
          sourceFile: collectionFile,
        })
      }
    })
  }

  if (
    globalSharp?.collections
      ?.getProperties()
      .some((property) => !matchedSharpCollections.has(propertyName(property) ?? ''))
  ) {
    issue('A legacy Sharp collections entry does not match an upload collection.')
    return
  }

  for (const migrate of apply) {
    migrate()
  }
  globalTransformersProperty?.remove()
  if (globalTransformersProperty && globalUpload?.getProperties().length === 0) {
    config.getProperty('upload')?.remove()
  }
  if (topLevelSharp) {
    config.getProperty('sharp')?.remove()
  }
}

export const migrateSharpToTransformer: Transform = {
  name: 'migrate-sharp-to-transformer',
  apply: ({ project }) => {
    const notes: string[] = []
    const files = project.getSourceFiles()
    const original = files.map((file) => file.getFullText())

    for (const file of files) {
      const configNames = findBuildConfigLocalNames(file)
      const calls = file
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .filter((call) => configNames.has(call.getExpression().getText()))
      for (const call of calls) {
        const config = call.getArguments()[0]?.asKind(SyntaxKind.ObjectLiteralExpression)
        if (config) {
          migrateConfig({ config, notes })
        } else {
          notes.push(
            `${file.getFilePath()}: Review the computed buildConfig argument for legacy Sharp options and global upload transformers.`,
          )
        }
      }
    }

    const filesChanged = files.flatMap((file, index) =>
      file.getFullText() === original[index] ? [] : [file.getFilePath()],
    )
    if (filesChanged.length > 0) {
      notes.push('Install @payloadcms/transformer-sharp if your migrated collections use Sharp.')
    }
    return { filesChanged, notes: notes.length ? notes : undefined }
  },
  description:
    'Move Sharp settings and global upload transformers to each upload collection. Keep native image sizes on the collection.',
}
