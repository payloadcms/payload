import type { Symbol as MorphSymbol, ObjectLiteralExpression, SourceFile } from 'ts-morph'

import { execSync } from 'child_process'
import globby from 'globby'
import path from 'path'
import { Node, Project, QuoteKind, SyntaxKind } from 'ts-morph'

import type {
  ConfigureOptions,
  DatabaseAdapter,
  DetectionResult,
  Modification,
  StorageAdapter,
  TransformationResult,
  WriteOptions,
  WriteResult,
} from './types.js'

import { debug } from '../../utils/log.js'
import {
  DB_ADAPTER_CONFIG,
  SHARP_TRANSFORMER_NAME,
  SHARP_TRANSFORMER_PACKAGE,
  STORAGE_ADAPTER_CONFIG,
} from './adapter-config.js'
import {
  addImportDeclaration,
  cleanupOrphanedImports,
  formatError,
  removeImportDeclaration,
} from './utils.js'

export function detectPayloadConfigStructure(sourceFile: SourceFile): DetectionResult {
  debug(`[AST] Detecting payload config structure in ${sourceFile.getFilePath()}`)

  // First find the actual name being used (might be aliased)
  const payloadImport = sourceFile
    .getImportDeclarations()
    .find((imp) => imp.getModuleSpecifierValue() === 'payload')

  const buildConfigImportSpec = payloadImport
    ?.getNamedImports()
    .find((spec) => spec.getName() === 'buildConfig')

  const aliasNode = buildConfigImportSpec?.getAliasNode()
  const buildConfigName = aliasNode ? aliasNode.getText() : 'buildConfig'

  debug(`[AST] Looking for function call: ${buildConfigName}`)

  // Find buildConfig call expression (using actual name in code)
  const buildConfigCall = sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((call) => {
      const expression = call.getExpression()
      return expression.getText() === buildConfigName
    })

  if (!buildConfigCall) {
    debug(`[AST] ✗ ${buildConfigName} call not found`)
    return {
      error: formatError({
        actual: `No ${buildConfigName} call found in file`,
        context: 'buildConfig call',
        expected: `export default ${buildConfigName}({ ... })`,
        technicalDetails: `Could not find CallExpression with identifier "${buildConfigName}"`,
      }),
      success: false,
    }
  }

  debug(`[AST] ✓ ${buildConfigName} call found`)

  // Get import statements
  const importStatements = sourceFile.getImportDeclarations()
  debug(`[AST] Found ${importStatements.length} import statements`)

  // Find db property if it exists
  const configObject = buildConfigCall.getArguments()[0]
  let dbProperty
  if (configObject && configObject.getKind() === SyntaxKind.ObjectLiteralExpression) {
    dbProperty = configObject
      .asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
      .getProperty('db')
      ?.asKind(SyntaxKind.PropertyAssignment)
  }

  debug(`[AST] db property: ${dbProperty ? '✓ found' : '✗ not found'}`)

  // Find plugins array if it exists
  let pluginsArray
  if (configObject && configObject.getKind() === SyntaxKind.ObjectLiteralExpression) {
    const objLiteral = configObject.asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
    const pluginsProperty = objLiteral.getProperty('plugins')

    // Handle PropertyAssignment (e.g., plugins: [...])
    const propertyAssignment = pluginsProperty?.asKind(SyntaxKind.PropertyAssignment)
    if (propertyAssignment) {
      const initializer = propertyAssignment.getInitializer()
      if (initializer?.getKind() === SyntaxKind.ArrayLiteralExpression) {
        pluginsArray = initializer.asKind(SyntaxKind.ArrayLiteralExpression)
      }
    }
    // For ShorthandPropertyAssignment (e.g., plugins), we can't get the array directly
    // but we'll detect it in addStorageAdapter
  }

  debug(`[AST] plugins array: ${pluginsArray ? '✓ found' : '✗ not found'}`)

  // Find all buildConfig calls for edge case detection (using actual name)
  const allBuildConfigCalls = sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((call) => {
      const expression = call.getExpression()
      return expression.getText() === buildConfigName
    })

  const hasImportAlias = !!aliasNode

  // Check for other Payload imports
  const payloadImports = payloadImport?.getNamedImports() || []
  const hasOtherPayloadImports =
    payloadImports.length > 1 || payloadImports.some((imp) => imp.getName() !== 'buildConfig')

  // Track database adapter imports
  let dbAdapterImportInfo
  for (const [, config] of Object.entries(DB_ADAPTER_CONFIG)) {
    const importDecl = sourceFile
      .getImportDeclarations()
      .find((imp) => imp.getModuleSpecifierValue() === config.packageName)

    if (importDecl) {
      const namedImports = importDecl.getNamedImports()
      dbAdapterImportInfo = {
        hasOtherImports: namedImports.length > 1,
        importDeclaration: importDecl,
        packageName: config.packageName,
      }
      break
    }
  }

  // Track storage adapter imports
  const storageAdapterImports = []
  for (const [, config] of Object.entries(STORAGE_ADAPTER_CONFIG)) {
    if (!config.packageName || !config.adapterName) {
      continue
    }

    const importDecl = sourceFile
      .getImportDeclarations()
      .find((imp) => imp.getModuleSpecifierValue() === config.packageName)

    if (importDecl) {
      const namedImports = importDecl.getNamedImports()
      storageAdapterImports.push({
        hasOtherImports: namedImports.length > 1,
        importDeclaration: importDecl,
        packageName: config.packageName,
      })
    }
  }

  const needsManualIntervention = hasImportAlias || allBuildConfigCalls.length > 2

  debug(
    `[AST] Edge cases: alias=${hasImportAlias}, multiple=${allBuildConfigCalls.length > 1}, otherImports=${hasOtherPayloadImports}, manual=${needsManualIntervention}`,
  )

  return {
    edgeCases: {
      hasImportAlias,
      hasOtherPayloadImports,
      multipleBuildConfigCalls: allBuildConfigCalls.length > 1,
      needsManualIntervention,
    },
    importSources: {
      dbAdapter: dbAdapterImportInfo,
      storage: storageAdapterImports.length > 0 ? storageAdapterImports : undefined,
    },
    sourceFile,
    structures: {
      buildConfigCall,
      dbProperty,
      importStatements,
      pluginsArray,
    },
    success: true,
  }
}

export function addDatabaseAdapter({
  adapter,
  envVarName = 'DATABASE_URL',
  sourceFile,
}: {
  adapter: DatabaseAdapter
  envVarName?: string
  sourceFile: SourceFile
}): TransformationResult {
  debug(`[AST] Adding database adapter: ${adapter} (envVar: ${envVarName})`)

  const modifications: Modification[] = []

  const detection = detectPayloadConfigStructure(sourceFile)

  if (!detection.success || !detection.structures) {
    return {
      error: detection.error,
      modifications: [],
      modified: false,
      success: false,
    }
  }

  const { buildConfigCall, dbProperty } = detection.structures
  const config = DB_ADAPTER_CONFIG[adapter]

  // Remove old db adapter imports and track position for replacement
  const oldAdapters = Object.values(DB_ADAPTER_CONFIG)
  const removedAdapters: string[] = []
  let importInsertIndex: number | undefined
  oldAdapters.forEach((oldConfig) => {
    if (oldConfig.packageName !== config.packageName) {
      const { removedIndex } = removeImportDeclaration({
        moduleSpecifier: oldConfig.packageName,
        sourceFile,
      })
      if (removedIndex !== undefined) {
        // Use the first removed adapter's position
        if (importInsertIndex === undefined) {
          importInsertIndex = removedIndex
        }
        removedAdapters.push(oldConfig.packageName)
        modifications.push({
          type: 'import-removed',
          description: `Removed import from '${oldConfig.packageName}'`,
        })
      }
    }
  })

  if (removedAdapters.length > 0) {
    debug(`[AST] Removed old adapter imports: ${removedAdapters.join(', ')}`)
  }

  // Add new import at the position of the removed one (or default position)
  addImportDeclaration({
    insertIndex: importInsertIndex,
    moduleSpecifier: config.packageName,
    namedImports: [config.adapterName],
    sourceFile,
  })
  modifications.push({
    type: 'import-added',
    description: `Added import: { ${config.adapterName} } from '${config.packageName}'`,
  })

  // Add special imports for specific adapters
  if (adapter === 'd1-sqlite') {
    debug('[AST] Adding special import: ./db/migrations')
    addImportDeclaration({
      defaultImport: 'migrations',
      moduleSpecifier: './db/migrations',
      sourceFile,
    })
    modifications.push({
      type: 'import-added',
      description: `Added import: migrations from './db/migrations'`,
    })
  }

  // Get config object
  const configObject = buildConfigCall.getArguments()[0]
  if (!configObject || configObject.getKind() !== SyntaxKind.ObjectLiteralExpression) {
    return {
      error: formatError({
        actual: 'buildConfig has no object literal argument',
        context: 'database adapter configuration',
        expected: 'buildConfig({ ... })',
        technicalDetails: 'buildConfig call must have an object literal as first argument',
      }),
      modifications: [],
      modified: false,
      success: false,
    }
  }

  const objLiteral = configObject.asKindOrThrow(SyntaxKind.ObjectLiteralExpression)

  const newDbCode = `db: ${config.configTemplate(envVarName)}`

  if (dbProperty) {
    // Replace existing db property
    // NOTE: Using replaceWithText() instead of remove() + insertPropertyAssignment()
    // to avoid double comma issues. When remove() is called, ts-morph doesn't always
    // clean up trailing commas correctly, which can result in syntax like "},," when
    // inserting a new property at that position. replaceWithText() preserves the
    // surrounding punctuation correctly.
    debug(`[AST] Replacing existing db property`)
    dbProperty.replaceWithText(newDbCode)
    modifications.push({
      type: 'property-added',
      description: `Replaced db property with ${adapter} adapter`,
    })
  } else {
    // No existing db property - insert at end
    const insertIndex = objLiteral.getProperties().length
    debug(`[AST] Adding db property at index ${insertIndex}`)
    objLiteral.insertPropertyAssignment(insertIndex, {
      name: 'db',
      initializer: config.configTemplate(envVarName),
    })
    modifications.push({
      type: 'property-added',
      description: `Added db property with ${adapter} adapter`,
    })
  }

  debug(`[AST] ✓ Database adapter ${adapter} added successfully`)

  return {
    modifications,
    modified: true,
    success: true,
  }
}

export function addStorageAdapter({
  adapter,
  sourceFile,
}: {
  adapter: StorageAdapter
  sourceFile: SourceFile
}): TransformationResult {
  debug(`[AST] Adding storage adapter: ${adapter}`)

  const modifications: Modification[] = []

  const detection = detectPayloadConfigStructure(sourceFile)

  if (!detection.success || !detection.structures) {
    return {
      error: detection.error,
      modifications: [],
      modified: false,
      success: false,
    }
  }

  const config = STORAGE_ADAPTER_CONFIG[adapter]

  // Local disk doesn't need any imports or storage adapters
  if (adapter === 'localDisk') {
    debug('[AST] localDisk storage adapter - no imports or storage adapters needed')
    return {
      modifications: [],
      modified: false,
      success: true,
    }
  }

  // Add import
  if (config.packageName && config.adapterName) {
    addImportDeclaration({
      moduleSpecifier: config.packageName,
      namedImports: [config.adapterName],
      sourceFile,
    })
    modifications.push({
      type: 'import-added',
      description: `Added import: { ${config.adapterName} } from '${config.packageName}'`,
    })
  }

  const { buildConfigCall } = detection.structures
  const configObject = buildConfigCall.getArguments()[0]

  if (!configObject || configObject.getKind() !== SyntaxKind.ObjectLiteralExpression) {
    return {
      error: formatError({
        actual: 'buildConfig has no object literal argument',
        context: 'storage adapter configuration',
        expected: 'buildConfig({ ... })',
        technicalDetails: 'buildConfig call must have an object literal as first argument',
      }),
      modifications: [],
      modified: false,
      success: false,
    }
  }

  const objLiteral = configObject.asKindOrThrow(SyntaxKind.ObjectLiteralExpression)

  // Find or create storage array
  const storagePropertyRaw = objLiteral.getProperty('storage')
  let storageProperty = storagePropertyRaw?.asKind(SyntaxKind.PropertyAssignment)

  // Check if it's a shorthand property (e.g., `storage` referencing an imported variable)
  const shorthandProperty = storagePropertyRaw?.asKind(SyntaxKind.ShorthandPropertyAssignment)

  if (shorthandProperty) {
    debug('[AST] Found shorthand storage property, converting to long form with spread')
    // Get the identifier name (usually 'storage')
    const identifierName = shorthandProperty.getName()

    // Find insert position before removing
    const allProperties = objLiteral.getProperties()
    const insertIndex = allProperties.indexOf(shorthandProperty)

    // Remove the shorthand property
    shorthandProperty.remove()

    // Create new property with spread operator: storage: [...storage, newAdapter]
    objLiteral.insertPropertyAssignment(insertIndex, {
      name: 'storage',
      initializer: `[...${identifierName}]`,
    })

    storageProperty = objLiteral.getProperty('storage')?.asKind(SyntaxKind.PropertyAssignment)
    modifications.push({
      type: 'property-added',
      description: `Converted shorthand storage property to array with spread syntax`,
    })
  } else if (!storageProperty) {
    debug('[AST] Creating new storage array')
    // Insert after the last property, not after trailing comments, which would produce `},,`
    const propertiesWithComments = objLiteral.getPropertiesWithComments()
    const lastProperty = objLiteral.getProperties().at(-1)
    const insertIndex = lastProperty ? propertiesWithComments.indexOf(lastProperty) + 1 : 0
    objLiteral.insertPropertyAssignment(insertIndex, {
      name: 'storage',
      initializer: '[]',
    })
    storageProperty = objLiteral.getProperty('storage')?.asKind(SyntaxKind.PropertyAssignment)
    modifications.push({
      type: 'property-added',
      description: `Created storage array`,
    })
  } else {
    debug('[AST] Reusing existing storage array')
  }

  if (!storageProperty) {
    return {
      error: formatError({
        actual: 'Failed to create or find storage property',
        context: 'storage adapter configuration',
        expected: 'storage array property',
        technicalDetails: 'Could not create or access storage property',
      }),
      modifications: [],
      modified: false,
      success: false,
    }
  }

  const initializer = storageProperty.getInitializer()
  if (!initializer || initializer.getKind() !== SyntaxKind.ArrayLiteralExpression) {
    return {
      error: formatError({
        actual: 'storage property is not an array',
        context: 'storage adapter configuration',
        expected: 'storage: [...]',
        technicalDetails: 'storage property must be an array literal expression',
      }),
      modifications: [],
      modified: false,
      success: false,
    }
  }

  const storageArray = initializer.asKindOrThrow(SyntaxKind.ArrayLiteralExpression)

  // Add storage adapter call
  const configText = config.configTemplate()
  if (configText) {
    storageArray.addElement(configText)
    modifications.push({
      type: 'property-added',
      description: `Added ${adapter} to storage array`,
    })
  }

  debug(`[AST] ✓ Storage adapter ${adapter} added successfully`)

  return {
    modifications,
    modified: true,
    success: true,
  }
}

export function removeSharp(
  sourceFile: SourceFile,
  { projectDir = path.dirname(sourceFile.getFilePath()) }: { projectDir?: string } = {},
): TransformationResult {
  debug('[AST] Removing sharp import and property')

  const cannotRemoveSharp = (technicalDetails: string): TransformationResult => ({
    error: {
      technicalDetails,
      userMessage: `Cannot remove Sharp. ${technicalDetails}`,
    },
    modifications: [],
    modified: false,
    success: false,
  })

  const detection = detectPayloadConfigStructure(sourceFile)

  if (!detection.success || !detection.structures) {
    return {
      error: detection.error,
      modifications: [],
      modified: false,
      success: false,
    }
  }

  const { buildConfigCall } = detection.structures
  const configObject = buildConfigCall.getArguments()[0]?.asKind(SyntaxKind.ObjectLiteralExpression)
  if (!configObject || detection.edgeCases?.multipleBuildConfigCalls) {
    return cannotRemoveSharp('Use a single buildConfig call with an inline config object.')
  }

  const collectionsProperty = configObject.getProperty('collections')
  const collections = collectionsProperty
    ?.asKind(SyntaxKind.PropertyAssignment)
    ?.getInitializerIfKind(SyntaxKind.ArrayLiteralExpression)
  if (collectionsProperty && !collections) {
    return cannotRemoveSharp('The collections list must be an inline array.')
  }

  const sharpProperty = configObject.getProperty('sharp')
  const nodesToRemove = new Map<SourceFile, Node[]>([
    [sourceFile, sharpProperty ? [sharpProperty] : []],
  ])
  const collectionRemovals: (() => void)[] = []
  const seenCollections = new Set<ObjectLiteralExpression>()

  for (const element of collections?.getElements() ?? []) {
    const collection = resolveCollectionObject({ element })
    if (!collection) {
      return cannotRemoveSharp(`Could not resolve collection ${element.getText()}.`)
    }
    if (seenCollections.has(collection)) {
      continue
    }
    seenCollections.add(collection)

    const ownerFile = collection.getSourceFile()
    if (!isProjectSourceFile({ projectDir, sourceFile: ownerFile })) {
      return cannotRemoveSharp(`Collection ${element.getText()} is outside the project.`)
    }

    const removal = planSharpTransformerRemoval({ isCollection: true, objLiteral: collection })
    if (!removal) {
      continue
    }

    if (removal.hasImageSizes && removal.hasOtherStages) {
      const name =
        collection
          .getProperty('slug')
          ?.asKind(SyntaxKind.PropertyAssignment)
          ?.getInitializer()
          ?.getText() ?? element.getText()
      return cannotRemoveSharp(
        `Collection ${name} has imageSizes and other transformers. Check which transformer provides its sizes.`,
      )
    }

    nodesToRemove.set(ownerFile, [...(nodesToRemove.get(ownerFile) ?? []), ...removal.stages])
    collectionRemovals.push(removal.apply)
  }

  const globalRemoval = planSharpTransformerRemoval({ objLiteral: configObject })
  nodesToRemove.get(sourceFile)?.push(...(globalRemoval?.stages ?? []))

  const importsToRemove = []
  for (const file of sourceFile.getProject().getSourceFiles()) {
    if (!isProjectSourceFile({ projectDir, sourceFile: file })) {
      continue
    }
    for (const reference of file.getImportStringLiterals()) {
      const moduleSpecifier = reference.getLiteralValue()
      if (!isSharpModule({ moduleSpecifier })) {
        continue
      }

      const declaration = reference.getParentIfKind(SyntaxKind.ImportDeclaration)
      const removalNodes = nodesToRemove.get(file)
      const bindings = [
        declaration?.getDefaultImport(),
        declaration?.getNamespaceImport(),
        ...(declaration
          ?.getNamedImports()
          .map((entry) => entry.getAliasNode() ?? entry.getNameNode()) ?? []),
      ].filter(Node.isIdentifier)

      if (
        !declaration ||
        !removalNodes ||
        !bindings.length ||
        bindings.some((binding) =>
          binding
            .findReferencesAsNodes()
            .some(
              (usage) =>
                ![declaration, ...removalNodes].some(
                  (node) =>
                    usage.getSourceFile() === file &&
                    usage.getStart() >= node.getStart() &&
                    usage.getEnd() <= node.getEnd(),
                ),
            ),
        )
      ) {
        return cannotRemoveSharp(`${file.getFilePath()} still references ${moduleSpecifier}.`)
      }

      importsToRemove.push({ declaration, moduleSpecifier })
    }
  }

  const modifications: Modification[] = []
  if (sharpProperty) {
    sharpProperty.remove()
    modifications.push({
      type: 'property-removed',
      description: 'Removed sharp property from config',
    })
  }

  for (const apply of collectionRemovals) {
    apply()
    modifications.push({
      type: 'property-removed',
      description: `Removed ${SHARP_TRANSFORMER_NAME} from collection upload transformers`,
    })
  }

  if (globalRemoval) {
    globalRemoval.apply()
    modifications.push({
      type: 'property-removed',
      description: `Removed ${SHARP_TRANSFORMER_NAME} from global upload transformers`,
    })
  }

  for (const { declaration, moduleSpecifier } of importsToRemove) {
    declaration.remove()
    modifications.push({
      type: 'import-removed',
      description: `Removed import from '${moduleSpecifier}'`,
    })
  }

  return {
    modifications,
    modified: modifications.length > 0,
    success: true,
  }
}

function isProjectSourceFile({
  projectDir,
  sourceFile,
}: {
  projectDir: string
  sourceFile: SourceFile
}): boolean {
  const relativePath = path.relative(projectDir, sourceFile.getFilePath())
  return (
    !path.isAbsolute(relativePath) &&
    !relativePath.split(path.sep).some((segment) => segment === '..' || segment === 'node_modules')
  )
}

function isSharpModule({ moduleSpecifier }: { moduleSpecifier: string }): boolean {
  return ['sharp', SHARP_TRANSFORMER_PACKAGE].some(
    (name) => moduleSpecifier === name || moduleSpecifier.startsWith(`${name}/`),
  )
}

/** This shouldn't be necessary once the templates are updated. Can't hurt to keep in, though */
export function removeCommentMarkers(sourceFile: SourceFile): SourceFile {
  // Get the full text and replace comment markers
  let text = sourceFile.getFullText()

  // Remove inline comment markers from imports
  text = text.replace(/\s*\/\/\s*database-adapter-import\s*$/gm, '')
  text = text.replace(/\s*\/\/\s*storage-adapter-import-placeholder\s*$/gm, '')

  // Remove standalone comment lines
  text = text.replace(/^\s*\/\/\s*database-adapter-config-start\s*\n/gm, '')
  text = text.replace(/^\s*\/\/\s*database-adapter-config-end\s*\n/gm, '')
  text = text.replace(/^\s*\/\/\s*storage-adapter-placeholder\s*\n/gm, '')

  // Also remove the placeholder line from template (storage-adapter-import-placeholder at top)
  text = text.replace(/^\/\/\s*storage-adapter-import-placeholder\s*\n/gm, '')

  // Replace the entire source file content
  sourceFile.replaceWithText(text)

  return sourceFile
}

/**
 * Validates payload config structure has required elements after transformation.
 * Checks that buildConfig() call exists and has a db property configured.
 */
export function validateStructure(sourceFile: SourceFile): WriteResult {
  debug('[AST] Validating payload config structure')

  const detection = detectPayloadConfigStructure(sourceFile)

  if (!detection.success) {
    debug('[AST] ✗ Validation failed: detection unsuccessful')
    return {
      error: detection.error,
      success: false,
    }
  }

  const { structures } = detection

  // Validate db property exists
  if (!structures?.dbProperty) {
    debug('[AST] ✗ Validation failed: db property missing')
    return {
      error: formatError({
        actual: 'No db property found',
        context: 'database configuration',
        expected: 'buildConfig must have a db property',
        technicalDetails: 'PropertyAssignment with name "db" not found in buildConfig object',
      }),
      success: false,
    }
  }

  debug('[AST] ✓ Validation passed')
  return { success: true }
}

export async function writeTransformedFile(
  sourceFile: SourceFile,
  options: WriteOptions = {},
): Promise<WriteResult> {
  const { formatWithOxfmt = true, validateStructure: shouldValidate = true } = options

  debug(`[AST] Writing transformed file: ${sourceFile.getFilePath()}`)

  // Validate if requested
  if (shouldValidate) {
    const validation = validateStructure(sourceFile)
    if (!validation.success) {
      return validation
    }
  }

  // Get file path and save to disk
  const filePath = sourceFile.getFilePath()

  // Format with ts-morph before saving (fixes trailing commas, indentation)
  debug('[AST] Formatting with ts-morph')
  sourceFile.formatText()

  // Write file
  debug('[AST] Writing file to disk')
  await sourceFile.save()

  // Format with oxfmt if requested
  if (formatWithOxfmt) {
    debug('[AST] Running oxfmt formatting via CLI')
    try {
      // Detect project directory (go up from file until we find package.json or use dirname)
      const projectDir = path.dirname(filePath)

      // Run oxfmt via CLI (avoids Jest/ESM compatibility issues)
      const oxfmtCmd = `npx oxfmt "${filePath}"`

      debug(`[AST] Executing: ${oxfmtCmd}`)
      execSync(oxfmtCmd, {
        cwd: projectDir,
        stdio: 'pipe', // Suppress output
      })
      debug('[AST] ✓ Oxfmt formatting successful')
    } catch (error) {
      // Log but don't fail if oxfmt fails (might not be installed)
      debug(
        `[AST] ⚠ Oxfmt formatting failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      )
      debug('[AST] Continuing with unformatted output')
    }
  } else {
    debug('[AST] Skipping oxfmt formatting (disabled)')
  }

  debug('[AST] ✓ File written successfully')

  return { success: true }
}

export async function configurePayloadConfig(
  filePath: string,
  options: ConfigureOptions = {},
): Promise<WriteResult> {
  debug(`[AST] Configuring payload config: ${filePath}`)
  debug(
    `[AST] Options: db=${options.db?.type}, storage=${options.storage}, removeSharp=${options.removeSharp}`,
  )

  const allModifications: Modification[] = []
  const allWarnings: string[] = []

  try {
    // Create Project and load source file with proper settings
    const project = new Project({
      compilerOptions: { allowJs: options.removeSharp },
      manipulationSettings: {
        quoteKind: QuoteKind.Single,
      },
    })
    let sourceFile = project.addSourceFileAtPath(filePath)

    // Run detection
    const detection = detectPayloadConfigStructure(sourceFile)
    if (!detection.success) {
      return detection
    }

    // Apply transformations based on options
    if (options.db) {
      debug('[AST] Applying database adapter transformation')
      const result = addDatabaseAdapter({
        adapter: options.db.type,
        envVarName: options.db.envVarName,
        sourceFile,
      })

      if (!result.success) {
        return {
          error: result.error,
          success: false,
        }
      }

      allModifications.push(...result.modifications)
      if (result.warnings) {
        allWarnings.push(...result.warnings)
      }
    }

    if (options.storage) {
      debug('[AST] Applying storage adapter transformation')
      const result = addStorageAdapter({ adapter: options.storage, sourceFile })

      if (!result.success) {
        return {
          error: result.error,
          success: false,
        }
      }

      allModifications.push(...result.modifications)
      if (result.warnings) {
        allWarnings.push(...result.warnings)
      }
    }

    if (options.removeSharp) {
      debug('[AST] Applying sharp removal')
      project.resolveSourceFileDependencies()
      if (options.projectDir) {
        const sourcePaths = await globby('**/*.{ts,tsx,cts,mts,js,jsx,cjs,mjs}', {
          absolute: true,
          cwd: options.projectDir,
          gitignore: true,
          ignore: ['**/node_modules/**'],
        })
        project.addSourceFilesAtPaths(sourcePaths)
      }
      const result = removeSharp(sourceFile, { projectDir: options.projectDir })

      if (!result.success) {
        return {
          error: result.error,
          success: false,
        }
      }

      allModifications.push(...result.modifications)
      if (result.warnings) {
        allWarnings.push(...result.warnings)
      }
    }

    // Remove comment markers from template
    sourceFile = removeCommentMarkers(sourceFile)

    // Cleanup orphaned imports after all transformations
    debug('[AST] Cleaning up orphaned imports')

    // Cleanup database adapter imports if db was removed
    for (const [, config] of Object.entries(DB_ADAPTER_CONFIG)) {
      if (options.db && config.packageName !== DB_ADAPTER_CONFIG[options.db.type].packageName) {
        const cleanup = cleanupOrphanedImports({
          importNames: [config.adapterName],
          moduleSpecifier: config.packageName,
          sourceFile,
        })
        if (cleanup.removed.length > 0) {
          cleanup.removed.forEach((importName) => {
            allModifications.push({
              type: 'import-removed',
              description: `Cleaned up unused import '${importName}' from '${config.packageName}'`,
            })
          })
        }
      }
    }

    // Log summary of modifications
    if (allModifications.length > 0) {
      debug(`[AST] Applied ${allModifications.length} modification(s):`)
      allModifications.forEach((mod) => {
        debug(`[AST]   - ${mod.type}: ${mod.description}`)
      })
    }

    if (allWarnings.length > 0) {
      debug(`[AST] ${allWarnings.length} warning(s):`)
      allWarnings.forEach((warning) => {
        debug(`[AST]   - ${warning}`)
      })
    }

    // Write transformed file with validation and formatting
    const configResult = await writeTransformedFile(sourceFile, {
      formatWithOxfmt: options.formatWithOxfmt,
      validateStructure: options.validateStructure ?? true,
    })

    if (configResult.success) {
      for (const file of project
        .getSourceFiles()
        .filter((file) => file !== sourceFile && !file.isSaved())) {
        await writeTransformedFile(file, {
          formatWithOxfmt: options.formatWithOxfmt,
          validateStructure: false,
        })
      }
    }

    return configResult
  } catch (error) {
    debug(`[AST] ✗ Configuration failed: ${error instanceof Error ? error.message : String(error)}`)
    return {
      error: formatError({
        actual: error instanceof Error ? error.message : String(error),
        context: 'configurePayloadConfig',
        expected: 'Successful file transformation',
        technicalDetails: error instanceof Error ? error.stack || error.message : String(error),
      }),
      success: false,
    }
  }
}

function resolveCollectionObject({
  element,
}: {
  element: Node
}): ObjectLiteralExpression | undefined {
  const visited = new Set<Node>()
  let node: Node | undefined = element

  while (node && !visited.has(node)) {
    visited.add(node)

    if (Node.isObjectLiteralExpression(node)) {
      return node
    }

    if (
      Node.isSatisfiesExpression(node) ||
      Node.isAsExpression(node) ||
      Node.isParenthesizedExpression(node)
    ) {
      node = node.getExpression()
    } else if (Node.isIdentifier(node)) {
      const symbol: MorphSymbol | undefined = node.getSymbol()
      const declaration: Node | undefined = (
        symbol?.getAliasedSymbol() ?? symbol
      )?.getDeclarations()[0]
      node = Node.isVariableDeclaration(declaration)
        ? declaration.getInitializer()
        : Node.isExportAssignment(declaration)
          ? declaration.getExpression()
          : undefined
    } else {
      break
    }
  }
}

/** Find the Sharp stages and prepare their removal without changing the config. */
function planSharpTransformerRemoval({
  isCollection = false,
  objLiteral,
}: {
  isCollection?: boolean
  objLiteral: ObjectLiteralExpression
}):
  | { apply: () => void; hasImageSizes: boolean; hasOtherStages: boolean; stages: Node[] }
  | undefined {
  const uploadProperty = objLiteral.getProperty('upload')?.asKind(SyntaxKind.PropertyAssignment)
  const uploadObject = uploadProperty?.getInitializerIfKind(SyntaxKind.ObjectLiteralExpression)
  const transformersProperty = uploadObject
    ?.getProperty('transformers')
    ?.asKind(SyntaxKind.PropertyAssignment)
  const transformersArray = transformersProperty?.getInitializerIfKind(
    SyntaxKind.ArrayLiteralExpression,
  )

  if (!uploadProperty || !uploadObject || !transformersProperty || !transformersArray) {
    return undefined
  }

  const stages = transformersArray.getElements()
  const sharpStages = stages.flatMap((element, index) =>
    isSharpTransformerCall({ element }) ? [{ element, index }] : [],
  )

  if (sharpStages.length === 0) {
    return undefined
  }

  const hasOtherStages = sharpStages.length < stages.length
  const imageSizes = uploadObject.getProperty('imageSizes')
  const declaredSizes = imageSizes
    ?.asKind(SyntaxKind.PropertyAssignment)
    ?.getInitializerIfKind(SyntaxKind.ArrayLiteralExpression)

  return {
    apply: () => {
      // Remove from the end so earlier indexes stay valid
      for (const { index } of sharpStages.reverse()) {
        transformersArray.removeElement(index)
      }

      if (!hasOtherStages) {
        transformersProperty.remove()
        if (isCollection) {
          imageSizes?.remove()
        }
      }

      if (uploadObject.getProperties().length === 0) {
        if (isCollection) {
          uploadProperty.setInitializer('true')
        } else {
          uploadProperty.remove()
        }
      }
    },
    hasImageSizes: !!imageSizes && declaredSizes?.getElements().length !== 0,
    hasOtherStages,
    stages: sharpStages.map(({ element }) => element),
  }
}

function isSharpTransformerCall({ element }: { element: Node }): boolean {
  const callee = element.asKind(SyntaxKind.CallExpression)?.getExpression()
  if (!Node.isIdentifier(callee)) {
    return false
  }

  return (
    callee
      .getSymbol()
      ?.getDeclarations()
      .some(
        (declaration) =>
          Node.isImportSpecifier(declaration) &&
          declaration.getName() === SHARP_TRANSFORMER_NAME &&
          declaration.getImportDeclaration().getModuleSpecifierValue() ===
            SHARP_TRANSFORMER_PACKAGE,
      ) ?? false
  )
}
