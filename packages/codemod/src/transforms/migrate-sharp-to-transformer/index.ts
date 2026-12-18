import type {
  ImportClause,
  ObjectLiteralExpression,
  PropertyAssignment,
  ShorthandPropertyAssignment,
  SourceFile,
} from 'ts-morph'

import { dirname, normalize, parse } from 'node:path'
import { Node, SymbolFlags, SyntaxKind, VariableDeclarationKind } from 'ts-morph'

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
const NATIVE_SIZE_OPTIONS = ['name', 'width', 'height', 'admin', 'generateImageName']
const NATIVE_FITS = ['contain', 'cover']
const SHARP_FITS = [...NATIVE_FITS, 'fill', 'inside', 'outside']
const SHARP_SIZE_OPTIONS = [
  'background',
  'crop',
  'fastShrinkOnLoad',
  'fit',
  'format',
  'formatOptions',
  'kernel',
  'onSmallerImage',
  'position',
  'quality',
  'trimOptions',
  'withoutEnlargement',
  'withoutReduction',
]

type Property = PropertyAssignment | ShorthandPropertyAssignment

function literalString({ node }: { node?: Node }): string | undefined {
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return node.getLiteralValue()
  }
}

function propertiesOf({
  object,
}: {
  object: ObjectLiteralExpression
}): Map<string, Property> | undefined {
  const properties = new Map<string, Property>()
  for (const property of object.getProperties()) {
    if (!Node.isPropertyAssignment(property) && !Node.isShorthandPropertyAssignment(property)) {
      return undefined
    }

    const nameNode = property.getNameNode()
    const name = Node.isIdentifier(nameNode)
      ? nameNode.getText()
      : literalString({ node: nameNode })
    if (name === undefined || name === '__proto__' || properties.has(name)) {
      return undefined
    }
    properties.set(name, property)
  }

  return properties
}

function valueOf({ property }: { property?: Property }): Node | undefined {
  if (Node.isPropertyAssignment(property)) {
    return property.getInitializer()
  }
  return property?.getNameNode()
}

function valueDeclaration({ node }: { node?: Node }): Node | undefined {
  if (Node.isIdentifier(node)) {
    return (
      node.getParentIfKind(SyntaxKind.ShorthandPropertyAssignment)?.getValueSymbol() ??
      node.getSymbol()
    )?.getDeclarations()[0]
  }
}

function unwrap({ expression }: { expression?: Node }): Node | undefined {
  while (
    Node.isAsExpression(expression) ||
    Node.isParenthesizedExpression(expression) ||
    Node.isSatisfiesExpression(expression)
  ) {
    expression = expression.getExpression()
  }
  return expression
}

function collectionObject({ element }: { element: Node }): ObjectLiteralExpression | undefined {
  let expression = unwrap({ expression: element })
  if (Node.isIdentifier(expression)) {
    const symbol = expression.getSymbol()
    const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0]
    if (
      Node.isVariableDeclaration(declaration) &&
      declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
    ) {
      expression = unwrap({ expression: declaration.getInitializer() })
    } else if (Node.isExportAssignment(declaration)) {
      expression = unwrap({ expression: declaration.getExpression() })
    }
  }

  return expression?.asKind(SyntaxKind.ObjectLiteralExpression)
}

function hasOtherCollectionReferences({ element }: { element: Node }): boolean {
  const usage = unwrap({ expression: element })
  if (!Node.isIdentifier(usage)) {
    return false
  }

  const symbol = usage.getSymbol()
  const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0]
  const binding = declaration?.asKind(SyntaxKind.VariableDeclaration)?.getNameNode()
  const references = (Node.isIdentifier(binding) ? binding : usage).findReferencesAsNodes()

  // Import and export aliases, type queries, and slug reads do not change or reuse the upload config.
  return references.some((reference) => {
    if (reference === usage || reference === binding) {
      return false
    }
    const parent = reference.getParent()
    return !(
      Node.isImportClause(parent) ||
      Node.isImportSpecifier(parent) ||
      Node.isExportSpecifier(parent) ||
      Node.isExportAssignment(parent) ||
      Node.isTypeQuery(parent) ||
      (Node.isPropertyAccessExpression(parent) &&
        parent.getExpression() === reference &&
        parent.getName() === 'slug')
    )
  })
}

function packageDirectory({
  file,
  packageDirectories,
}: {
  file: SourceFile
  packageDirectories: Set<string>
}) {
  const filePath = normalize(file.getFilePath())
  const { root } = parse(filePath)
  let directory = dirname(filePath)
  while (directory !== root && !packageDirectories.has(directory)) {
    directory = dirname(directory)
  }
  return packageDirectories.has(directory) ? directory : undefined
}

function namedImports({ name, file, module }: { file: SourceFile; module: string; name: string }) {
  return file
    .getImportDeclarations()
    .filter(
      (declaration) =>
        declaration.getModuleSpecifierValue() === module && !declaration.isTypeOnly(),
    )
    .flatMap((declaration) => declaration.getNamedImports())
    .filter((specifier) => specifier.getName() === name && !specifier.isTypeOnly())
}

function getBuildConfigCalls({ node }: { node: Node }) {
  const imports = namedImports({
    name: 'buildConfig',
    file: node.getSourceFile(),
    module: 'payload',
  })
  if (!imports.length) {
    return []
  }

  return node.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => {
    const declaration = valueDeclaration({ node: call.getExpression() })
    return imports.some((specifier) => specifier === declaration)
  })
}

function bindingInScope({ name, node }: { name: string; node: Node }) {
  return node
    .getSymbolsInScope(SymbolFlags.Value | SymbolFlags.Alias)
    .find((symbol) => symbol.getName() === name)
    ?.getDeclarations()[0]
}

function defaultImport({ node }: { node?: Node }): ImportClause | undefined {
  const declaration = valueDeclaration({ node })
  if (
    Node.isImportClause(declaration) &&
    !declaration.isTypeOnly() &&
    declaration.getDefaultImport()?.getText() === node?.getText()
  ) {
    return declaration
  }
}

function sharpImportIn({ file }: { file: SourceFile }) {
  return file.getImportDeclaration(
    (entry) =>
      entry.getModuleSpecifierValue() === 'sharp' &&
      !entry.isTypeOnly() &&
      !!entry.getDefaultImport(),
  )
}

function importWithoutSemicolon({
  declaration,
  file,
}: {
  declaration: Parameters<SourceFile['addImportDeclaration']>[0]
  file: SourceFile
}) {
  const imports = file.getImportDeclarations()
  const added = file.addImportDeclaration(declaration)
  const addedText = added.getText()
  if (
    imports.length &&
    imports.every((entry) => !entry.getText().endsWith(';')) &&
    addedText.endsWith(';')
  ) {
    added.replaceWithText(addedText.slice(0, -1))
  }
}

function isStaticOption({ value }: { value?: Node }): boolean {
  const expression = unwrap({ expression: value })
  if (
    Node.isLiteralExpression(expression) ||
    Node.isTrueLiteral(expression) ||
    Node.isFalseLiteral(expression) ||
    Node.isNullLiteral(expression)
  ) {
    return true
  }
  if (Node.isIdentifier(expression)) {
    const declaration = valueDeclaration({ node: expression })
    return (
      (!declaration && expression.getText() === 'undefined') ||
      (Node.isVariableDeclaration(declaration) &&
        declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const)
    )
  }
  if (Node.isObjectLiteralExpression(expression)) {
    const properties = propertiesOf({ object: expression })
    return (
      !!properties &&
      [...properties.values()].every((property) => isStaticOption({ value: valueOf({ property }) }))
    )
  }
  if (Node.isArrayLiteralExpression(expression)) {
    return expression.getElements().every((value) => isStaticOption({ value }))
  }
  if (Node.isArrowFunction(expression) || Node.isFunctionExpression(expression)) {
    // Moving a callback does not run it, but copying it would invalidate any nested config plan.
    return getBuildConfigCalls({ node: expression }).length === 0
  }
  return false
}

function readImageSizes({
  hasSharp,
  value,
}: {
  hasSharp: boolean
  value?: Node
}): { issue: string } | { moved: Property[]; overrides: string[] } {
  const elements = value?.asKind(SyntaxKind.ArrayLiteralExpression)?.getElements()
  if (!elements?.every(Node.isObjectLiteralExpression)) {
    return { issue: 'has computed image sizes. Make the size list and its entries inline.' }
  }

  const moved: Property[] = []
  const overrides: string[] = []
  const seen = new Set<string>()
  for (const element of elements) {
    const properties = propertiesOf({ object: element })
    const name = literalString({ node: valueOf({ property: properties?.get('name') }) })
    if (!properties || !name) {
      return {
        issue: 'has computed image sizes or a spread. Give each size a literal name and options.',
      }
    }
    if (seen.has(name)) {
      return {
        issue: `has more than one image size named "${name}". Give each size a unique name.`,
      }
    }
    seen.add(name)

    const fit = literalString({ node: valueOf({ property: properties.get('fit') }) })
    const allowedFits = hasSharp ? SHARP_FITS : NATIVE_FITS
    const extra = [...properties].filter(
      ([key]) => !NATIVE_SIZE_OPTIONS.includes(key) && (key !== 'fit' || hasSharp),
    )
    if (
      (properties.has('fit') && (!fit || !allowedFits.includes(fit))) ||
      extra.some(([key]) => !hasSharp || !SHARP_SIZE_OPTIONS.includes(key))
    ) {
      return {
        issue: `has computed or unsupported options on image size "${name}". Check its image provider and size options.`,
      }
    }

    if (
      (properties.has('onSmallerImage') && properties.has('withoutEnlargement')) ||
      (properties.has('formatOptions') &&
        (properties.has('format') || properties.has('quality'))) ||
      (fit === 'contain' &&
        ['format', 'onSmallerImage', 'quality'].some((key) => properties.has(key)))
    ) {
      return {
        issue: `has conflicting Sharp settings on image size "${name}". Review these options before moving them.`,
      }
    }

    if (extra.length) {
      const key =
        /^[A-Z_$][\w$]*$/i.test(name) && name !== '__proto__' ? name : `[${JSON.stringify(name)}]`
      const options = extra.map(([, property]) => property)
      overrides.push(`${key}: { ${options.map((property) => property.getText()).join(', ')} }`)
      moved.push(...options)
    }
  }

  return { moved, overrides }
}

function migrateConfig({
  collections,
  config,
  notes,
  packageDirectories,
}: {
  collections: Array<{ element: Node; object: ObjectLiteralExpression | undefined }>
  config: ObjectLiteralExpression
  notes: string[]
  packageDirectories: Set<string>
}) {
  const file = config.getSourceFile()
  const issue = (message: string) => notes.push(`${file.getFilePath()}: ${message}`)
  const properties = propertiesOf({ object: config })
  if (!properties) {
    issue(
      'The config has computed properties, duplicates, or a spread. Review its Sharp and upload options manually.',
    )
    return
  }

  const globalUpload = valueOf({ property: properties.get('upload') })?.asKind(
    SyntaxKind.ObjectLiteralExpression,
  )
  const globalUploadProperties = globalUpload && propertiesOf({ object: globalUpload })
  if (globalUploadProperties?.has('transformers')) {
    issue(
      'Move global `upload.transformers` to the relevant collections manually. Keep the other global upload options in place.',
    )
    return
  }
  if (properties.has('upload') && !globalUploadProperties) {
    issue(
      'Global `upload` has computed properties, duplicates, or a spread. If it defines transformers, move them to the relevant collections manually.',
    )
    return
  }

  const sharp = properties.get('sharp')
  const sharpValue = valueOf({ property: sharp })
  const sharpImport = defaultImport({ node: sharpValue })
  if (sharp && (!sharpValue || !sharpImport)) {
    issue(
      'The top-level `sharp` dependency is computed or indirect. Pass it to each collection transformer manually.',
    )
    return
  }

  const collectionArray = valueOf({ property: properties.get('collections') })?.asKind(
    SyntaxKind.ArrayLiteralExpression,
  )
  if (!collectionArray && (sharp || properties.has('collections'))) {
    issue(
      'The `collections` list is computed or indirect. Use an inline array or migrate these collections manually.',
    )
    return
  }

  const changes: (() => void)[] = []
  const configDirectory = packageDirectory({ file, packageDirectories })
  for (const { element, object: collection } of collections) {
    if (!collection) {
      issue(
        `Could not resolve collection \`${element.getText()}\` to an object literal. Migrate it manually.`,
      )
      return
    }

    const collectionProperties = propertiesOf({ object: collection })
    const slug = literalString({ node: valueOf({ property: collectionProperties?.get('slug') }) })
    const label = `Collection "${slug ?? element.getText()}"`
    if (!collectionProperties) {
      issue(
        `${label} has computed properties, duplicates, or a spread. Review its upload options manually.`,
      )
      return
    }

    const uploadProperty = collectionProperties.get('upload')
    const uploadValue = valueOf({ property: uploadProperty })
    const upload = uploadValue?.asKind(SyntaxKind.ObjectLiteralExpression)
    const uploadProperties = upload && propertiesOf({ object: upload })
    const moved = [...(uploadProperties ?? [])]
      .filter(([name]) => SHARP_UPLOAD_OPTIONS.includes(name))
      .map(([, property]) => property)
    const hasSharp = Boolean(sharp || moved.length)
    if (hasSharp && hasOtherCollectionReferences({ element })) {
      issue(`${label} has other references. Review its transformer configuration manually.`)
      return
    }
    if (!uploadProperty || Node.isFalseLiteral(uploadValue)) {
      continue
    }

    if (
      !Node.isPropertyAssignment(uploadProperty) ||
      (!uploadProperties && !Node.isTrueLiteral(uploadValue))
    ) {
      issue(
        `${label} has computed upload options, duplicates, or a spread. Review these options manually.`,
      )
      return
    }

    if (uploadProperties?.has('transformers')) {
      if (!hasSharp) {
        continue
      }
      issue(
        `${label} has existing transformers. Merge its Sharp options and check the order manually.`,
      )
      return
    }

    const sizes = uploadProperties?.get('imageSizes')
    const sizeConfig = sizes
      ? readImageSizes({ hasSharp, value: valueOf({ property: sizes }) })
      : undefined
    if (sizeConfig && 'issue' in sizeConfig) {
      issue(`${label} ${sizeConfig.issue}`)
      return
    }
    if (!hasSharp) {
      continue
    }
    const movedOptions = [...moved, ...(sizeConfig?.moved ?? [])]
    const computedOption = movedOptions.find(
      (property) => !isStaticOption({ value: valueOf({ property }) }),
    )
    if (computedOption) {
      issue(
        `${label} has a computed Sharp option (${computedOption.getName()}). Move it manually and preserve when it is evaluated.`,
      )
      return
    }
    const collectionFile = collection.getSourceFile()
    if (packageDirectory({ file: collectionFile, packageDirectories }) !== configDirectory) {
      issue(
        `${label} belongs to a different package. Add its Sharp transformer and dependencies manually.`,
      )
      return
    }

    const transformerImport = namedImports({
      name: TRANSFORMER_NAME,
      file: collectionFile,
      module: TRANSFORMER_MODULE,
    })[0]
    const transformerName = transformerImport?.getAliasNode()?.getText() ?? TRANSFORMER_NAME
    if (bindingInScope({ name: transformerName, node: collection }) !== transformerImport) {
      issue(
        `The Sharp transformer import is shadowed in ${label}. Choose an unambiguous import name.`,
      )
      return
    }

    let sharpName = sharpValue?.getText()
    let addSharpImport = false
    if (sharpImport && collectionFile !== file) {
      if (
        sharpImport
          .getParentIfKindOrThrow(SyntaxKind.ImportDeclaration)
          .getModuleSpecifierValue() !== 'sharp'
      ) {
        issue(
          `${label} uses a custom Sharp dependency from another file. Import it into the collection manually.`,
        )
        return
      }
      const existing = sharpImportIn({ file: collectionFile })
      const existingClause = existing?.getImportClause()
      sharpName = existing?.getDefaultImport()?.getText() ?? 'sharp'
      addSharpImport = !existingClause
      if (
        bindingInScope({ name: sharpName, node: collection }) !== existingClause ||
        (!transformerImport && sharpName === transformerName)
      ) {
        issue(
          `The Sharp dependency name is already in use in ${label}. Import it with an unambiguous name.`,
        )
        return
      }
    } else if (
      sharpImport &&
      sharpName &&
      bindingInScope({ name: sharpName, node: collection }) !== sharpImport
    ) {
      issue(`The Sharp dependency is shadowed in ${label}. Use an unambiguous name.`)
      return
    }

    const options = moved.map((option) => option.getText())
    if (sharpName) {
      options.push(sharpName === 'sharp' ? sharpName : `sharp: ${sharpName}`)
    }
    if (sizeConfig?.overrides.length) {
      options.push(`variants: { ${sizeConfig.overrides.join(', ')} }`)
    }

    const transformers = `[${transformerName}(${options.length ? `{ ${options.join(', ')} }` : ''})]`
    changes.push(() => {
      for (const property of movedOptions) {
        property.remove()
      }
      if (upload) {
        upload.addPropertyAssignment({ name: 'transformers', initializer: transformers })
      } else {
        uploadProperty.setInitializer(`{ transformers: ${transformers} }`)
      }
      if (addSharpImport && !sharpImportIn({ file: collectionFile })) {
        importWithoutSemicolon({
          declaration: { defaultImport: sharpName, moduleSpecifier: 'sharp' },
          file: collectionFile,
        })
      }
      if (
        !transformerImport &&
        !namedImports({
          name: TRANSFORMER_NAME,
          file: collectionFile,
          module: TRANSFORMER_MODULE,
        }).length
      ) {
        importWithoutSemicolon({
          declaration: { moduleSpecifier: TRANSFORMER_MODULE, namedImports: [TRANSFORMER_NAME] },
          file: collectionFile,
        })
      }
    })
  }

  if (sharp && !changes.length) {
    issue('There is no upload collection for the top-level Sharp dependency. Review it manually.')
    return
  }

  for (const change of changes) {
    change()
  }
  sharp?.remove()

  const sharpIdentifier = sharpImport?.getDefaultImport()
  if (
    sharpIdentifier?.findReferencesAsNodes().every((reference) => reference === sharpIdentifier)
  ) {
    const declaration = sharpImport?.getParentIfKindOrThrow(SyntaxKind.ImportDeclaration)
    if (declaration?.getModuleSpecifierValue() === 'sharp') {
      if (declaration.getNamedImports().length || declaration.getNamespaceImport()) {
        declaration.removeDefaultImport()
      } else {
        declaration.remove()
      }
    }
  }
}

export const migrateSharpToTransformer: Transform = {
  name: 'migrate-sharp-to-transformer',
  apply: ({ packageJsons, project }) => {
    const notes: string[] = []
    const files = project.getSourceFiles()
    const original = files.map((file) => file.getFullText())
    const packageDirectories = new Set(packageJsons.map(({ path }) => dirname(normalize(path))))
    const sourceFiles = new Set(files)
    const configs = files.flatMap((file) =>
      getBuildConfigCalls({ node: file }).flatMap((call) => {
        const config = call.getArguments()[0]?.asKind(SyntaxKind.ObjectLiteralExpression)
        if (!config) {
          notes.push(
            `${file.getFilePath()}: Review the computed buildConfig argument for legacy Sharp options and global upload transformers.`,
          )
          return []
        }
        const property = propertiesOf({ object: config })?.get('collections')
        const collections =
          valueOf({ property })
            ?.asKind(SyntaxKind.ArrayLiteralExpression)
            ?.getElements()
            .map((element) => {
              const object = collectionObject({ element })
              if (!object || !sourceFiles.has(object.getSourceFile())) {
                return { element, object: undefined }
              }
              return { element, object }
            }) ?? []

        return [{ collections, config }]
      }),
    )

    for (const entry of configs) {
      migrateConfig({ ...entry, notes, packageDirectories })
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
    'Move static v3 Sharp settings to collection transformers and keep native image sizes on the collection.',
}
