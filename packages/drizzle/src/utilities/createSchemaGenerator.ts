import type { GenerateSchema } from 'payload'

import { existsSync } from 'fs'
import { writeFile } from 'fs/promises'
import path from 'path'

import type { ColumnToCodeConverter, DrizzleAdapter } from '../types.js'

import { formatGeneratedFile } from './formatGeneratedFile.js'

/**
 * @example
 * console.log(sanitizeObjectKey("oneTwo"));   // oneTwo
 * console.log(sanitizeObjectKey("one-two"));  // 'one-two'
 * console.log(sanitizeObjectKey("_one$Two3")); // _one$Two3
 * console.log(sanitizeObjectKey("3invalid")); // '3invalid'
 */
const sanitizeObjectKey = (key: string) => {
  // Regular expression for a valid identifier
  const identifierRegex = /^[a-z_$][\w$]*$/i
  if (identifierRegex.test(key)) {
    return key
  }

  return `'${key}'`
}

/**
 * @example
 * (columns default-valuesID) -> columns['default-valuesID']
 * (columns defaultValues) -> columns.defaultValues
 */
const accessProperty = (objName: string, key: string) => {
  const sanitized = sanitizeObjectKey(key)

  if (sanitized.startsWith("'")) {
    return `${objName}[${sanitized}]`
  }

  return `${objName}.${key}`
}

export const createSchemaGenerator = ({
  columnToCodeConverter,
  corePackageSuffix,
  defaultOutputFile,
  enumImport,
  schemaImport,
  tableImport,
}: {
  columnToCodeConverter: ColumnToCodeConverter
  corePackageSuffix: string
  defaultOutputFile?: string
  enumImport?: string
  schemaImport?: string
  tableImport: string
}): GenerateSchema => {
  return async function generateSchema(
    this: DrizzleAdapter,
    { log = true, outputFile = defaultOutputFile, prettify = true } = {},
  ) {
    const importDeclarations: Record<string, Set<string>> = {}

    const tableDeclarations: string[] = []
    const enumDeclarations: string[] = []

    const addImport = (from: string, name: string) => {
      if (!importDeclarations[from]) {
        importDeclarations[from] = new Set()
      }

      importDeclarations[from].add(name)
    }

    const corePackage = `${this.packageName}/drizzle/${corePackageSuffix}`

    let schemaDeclaration: null | string = null

    if (this.schemaName) {
      addImport(corePackage, schemaImport)
      schemaDeclaration = `export const db_schema = ${schemaImport}('${this.schemaName}')`
    }

    const enumFn = this.schemaName ? `db_schema.enum` : enumImport

    const enumsList: string[] = []
    const addEnum = (name: string, options: string[]) => {
      if (enumsList.some((each) => each === name)) {
        return
      }
      enumsList.push(name)
      enumDeclarations.push(
        `export const ${name} = ${enumFn}('${name}', [${options.map((option) => `'${option}'`).join(', ')}])`,
      )
    }

    if (this.payload.config.localization && enumImport) {
      addEnum('enum__locales', this.payload.config.localization.localeCodes)
    }

    const tableFn = this.schemaName ? `db_schema.table` : tableImport

    if (!this.schemaName) {
      addImport(corePackage, tableImport)
    }

    addImport(corePackage, 'index')
    addImport(corePackage, 'uniqueIndex')
    addImport(corePackage, 'foreignKey')

    addImport(`${this.packageName}/drizzle`, 'sql')
    addImport(`${this.packageName}/drizzle`, 'defineRelations')

    const fkGraph: Record<string, Set<string>> = {}

    for (const tableName in this.rawTables) {
      fkGraph[tableName] = new Set()
      const table = this.rawTables[tableName]

      for (const colKey in table.columns) {
        const col = table.columns[colKey]

        if (col.reference && col.reference.table !== tableName) {
          fkGraph[tableName].add(col.reference.table)
        }
      }

      for (const fkKey in table.foreignKeys ?? {}) {
        for (const foreignColumn of table.foreignKeys![fkKey].foreignColumns) {
          if (foreignColumn.table !== tableName) {
            fkGraph[tableName].add(foreignColumn.table)
          }
        }
      }
    }

    const extraConfigType =
      corePackageSuffix === 'pg-core' ? 'PgTableExtraConfigValue' : 'SQLiteTableExtraConfigValue'

    const canReach = (from: string, target: string, visited: Set<string>): boolean => {
      if (from === target) {
        return true
      }

      if (visited.has(from)) {
        return false
      }

      visited.add(from)

      for (const neighbor of fkGraph[from] ?? []) {
        if (canReach(neighbor, target, visited)) {
          return true
        }
      }

      return false
    }

    const circularEdges = new Set<string>()

    for (const tableA in fkGraph) {
      for (const tableB of fkGraph[tableA]) {
        if (canReach(tableB, tableA, new Set())) {
          circularEdges.add(`${tableA}:${tableB}`)
        }
      }
    }

    for (const tableName in this.rawTables) {
      const table = this.rawTables[tableName]

      const extrasDeclarations: string[] = []

      /**
       * A table-level foreign key to its own table, or to a table that points back at it, makes
       * TypeScript infer the table's type from its own initializer (TS7022). An explicit return
       * type on the extras callback breaks that cycle, like `AnyPgColumn` does for `.references()`.
       */
      const extrasNeedReturnType = Object.values(table.foreignKeys ?? {}).some((foreignKey) =>
        foreignKey.foreignColumns.some(
          (foreignColumn) =>
            foreignColumn.table === tableName ||
            circularEdges.has(`${tableName}:${foreignColumn.table}`),
        ),
      )

      if (extrasNeedReturnType) {
        addImport(corePackage, `type ${extraConfigType}`)
      }

      if (table.indexes) {
        for (const key in table.indexes) {
          const index = table.indexes[key]
          let indexDeclaration = `${index.unique ? 'uniqueIndex' : 'index'}('${index.name}')`
          indexDeclaration += `.on(${typeof index.on === 'string' ? `${accessProperty('columns', index.on)}` : `${index.on.map((on) => `${accessProperty('columns', on)}`).join(', ')}`}),`
          extrasDeclarations.push(indexDeclaration)
        }
      }

      if (table.foreignKeys) {
        for (const key in table.foreignKeys) {
          const foreignKey = table.foreignKeys[key]

          let foreignKeyDeclaration = `foreignKey({
      columns: [${foreignKey.columns.map((col) => `columns['${col}']`).join(', ')}],
      foreignColumns: [${foreignKey.foreignColumns.map((col) => `${accessProperty(col.table, col.name)}`).join(', ')}],
      name: '${foreignKey.name}'
    })`

          if (foreignKey.onDelete) {
            foreignKeyDeclaration += `.onDelete('${foreignKey.onDelete}')`
          }
          if (foreignKey.onUpdate) {
            foreignKeyDeclaration += `.onUpdate('${foreignKey.onDelete}')`
          }

          foreignKeyDeclaration += ','

          extrasDeclarations.push(foreignKeyDeclaration)
        }
      }

      const tableCode = `
export const ${tableName} = ${tableFn}('${tableName}', {
${Object.entries(table.columns)
  .map(
    ([key, column]) =>
      `  ${sanitizeObjectKey(key)}: ${columnToCodeConverter({
        adapter: this,
        addEnum,
        addImport,
        circularEdges,
        column,
        locales: this.payload.config.localization
          ? this.payload.config.localization.localeCodes
          : undefined,
        tableKey: tableName,
      })},`,
  )
  .join('\n')}
}${
        extrasDeclarations.length
          ? `, (columns)${extrasNeedReturnType ? `: ${extraConfigType}[]` : ''} => [
    ${extrasDeclarations.join(' ')}
]`
          : ''
      }
)
`

      tableDeclarations.push(tableCode)
    }

    // drizzle v1 (RQB v2) defines every relation in a single `defineRelations` call. Mirror
    // `buildDrizzleRelations`: a `one` relation is owned by the table its `from` columns belong
    // to, `many` relations only carry an alias, and keys that collide with columns are mangled.
    const relationConfigs: Record<string, string[]> = {}
    const usedRelationKeys: Record<string, Set<string>> = {}

    const getOwnerConfig = (owner: string): string[] => {
      if (!relationConfigs[owner]) {
        relationConfigs[owner] = []
      }
      return relationConfigs[owner]
    }

    const resolveRelationKey = (owner: string, key: string): string => {
      const columns = this.rawTables[owner]?.columns ?? {}
      if (!usedRelationKeys[owner]) {
        usedRelationKeys[owner] = new Set()
      }
      let relationKey = key
      while (relationKey in columns || usedRelationKeys[owner].has(relationKey)) {
        relationKey = `_${relationKey}`
      }
      usedRelationKeys[owner].add(relationKey)
      return relationKey
    }

    for (const tableName in this.rawRelations) {
      const relations = this.rawRelations[tableName]

      for (const key in relations) {
        const relation = relations[key]

        if (relation.type === 'one') {
          const owner = relation.fields[0]?.table ?? tableName
          const relationKey = resolveRelationKey(owner, key)

          const from = relation.fields
            .map((field) => accessProperty(accessProperty('r', field.table), field.name))
            .join(', ')
          const to = relation.references
            .map((col) => accessProperty(accessProperty('r', relation.to), col))
            .join(', ')

          getOwnerConfig(owner).push(
            `${sanitizeObjectKey(relationKey)}: ${accessProperty('r.one', relation.to)}({
      from: [${from}],${relation.relationName ? `\n      alias: '${relation.relationName}',` : ''}
      optional: true,
      to: [${to}],
    }),`,
          )
        } else if (this.rawTables[relation.to]) {
          const relationKey = resolveRelationKey(tableName, key)

          getOwnerConfig(tableName).push(
            `${sanitizeObjectKey(relationKey)}: ${accessProperty('r.many', relation.to)}({${relation.relationName ? `\n      alias: '${relation.relationName}',` : ''}
    }),`,
          )
        }
      }
    }

    const relationsSchemaArg = `{ ${Object.keys(this.rawTables).join(', ')} }`

    const relationsDeclaration = Object.keys(relationConfigs).length
      ? `export const relations = defineRelations(${relationsSchemaArg}, (r) => ({
  ${Object.entries(relationConfigs)
    .map(
      ([owner, props]) => `${sanitizeObjectKey(owner)}: {
    ${props.join('\n    ')}
  },`,
    )
    .join('\n  ')}
}))`
      : `export const relations = defineRelations(${relationsSchemaArg})`

    if (enumDeclarations.length && !this.schemaName) {
      addImport(corePackage, enumImport)
    }

    const importDeclarationsSanitized: string[] = []

    for (const moduleName in importDeclarations) {
      const moduleImports = importDeclarations[moduleName]

      importDeclarationsSanitized.push(
        `import { ${Array.from(moduleImports).join(', ')} } from '${moduleName}'`,
      )
    }

    // In drizzle v1 the typed database schema is the `defineRelations` output.
    const schemaType = `
type DatabaseSchema = typeof relations
    `

    const finalDeclaration = `
declare module '${this.packageName}' {
  export interface GeneratedDatabaseSchema {
    schema: DatabaseSchema
  }
}
    `

    const warning = `
/* tslint:disable */
/* eslint-disable */
/**
 * This file was automatically generated by Payload.
 * DO NOT MODIFY IT BY HAND. Instead, modify your source Payload config,
 * and re-run \`payload generate:db-schema\` to regenerate this file.
 */
`

    const importTypes = `import type {} from '${this.packageName}'`

    const code = [
      warning,
      importTypes,
      ...importDeclarationsSanitized,
      schemaDeclaration,
      ...enumDeclarations,
      ...tableDeclarations,
      relationsDeclaration,
      schemaType,
      finalDeclaration,
    ]
      .filter(Boolean)
      .join('\n')

    if (!outputFile) {
      const cwd = process.cwd()
      const srcDir = path.resolve(cwd, 'src')

      if (existsSync(srcDir)) {
        outputFile = path.resolve(srcDir, 'payload-generated-schema.ts')
      } else {
        outputFile = path.resolve(cwd, 'payload-generated-schema.ts')
      }
    }

    await writeFile(outputFile, code, 'utf-8')

    if (prettify) {
      await formatGeneratedFile({ filePath: outputFile, logger: this.payload.logger })
    }

    if (log) {
      this.payload.logger.info(`Written ${outputFile}`)
    }

    return { outputFile }
  }
}
