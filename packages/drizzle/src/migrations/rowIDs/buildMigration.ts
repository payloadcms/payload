import type { DrizzleAdapter, RequireDrizzleKit } from '../../types.js'
import type { RowIDMigrationPlan, RowIDSnapshot, RowIDTable } from './types.js'

/** Prepare the row-key conversion separately from unrelated config changes. */
export async function buildRowIDMigration({
  adapter,
  after: nextSnapshot,
  before: previousSnapshot,
  generateMigration,
}: {
  adapter: { idType: 'number' | DrizzleAdapter['idType'] }
  after: unknown
  before: unknown
  generateMigration: Awaited<ReturnType<RequireDrizzleKit>>['generateMigration']
}): Promise<{ plan?: RowIDMigrationPlan; snapshot: RowIDSnapshot }> {
  const before = previousSnapshot as RowIDSnapshot
  const after = nextSnapshot as RowIDSnapshot
  const snapshot = structuredClone(before)
  const conversions = new Map<
    string,
    NonNullable<RowIDMigrationPlan['tables'][number]['conversion']>
  >()
  const relationKey = ({ name, schema }: { name: string; schema?: string }) =>
    before.dialect === 'postgresql'
      ? `${schema || 'public'}\0${name}`
      : name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
  const relationNames = ({ sequences, tables, views }: RowIDSnapshot) => [
    ...Object.values(tables).flatMap((table) =>
      [
        table.name,
        ...Object.keys(table.indexes),
        ...Object.keys(table.uniqueConstraints ?? {}),
        ...Object.keys(table.compositePrimaryKeys ?? {}),
      ].map((name) => relationKey({ name, schema: table.schema })),
    ),
    ...Object.values(views ?? {}).map(relationKey),
    ...Object.values(sequences ?? {}).map(relationKey),
  ]
  const previousNames = new Set(relationNames(before))
  const usedNames = new Set([...previousNames, ...relationNames(after)])
  let counter = 0
  const reserve = ({ prefix, schema }: { prefix: string; schema?: string }) => {
    let name: string
    do {
      name = `${prefix}${counter++}`
    } while (usedNames.has(relationKey({ name, schema })))
    usedNames.add(relationKey({ name, schema }))
    return name
  }

  for (const [key, table] of Object.entries(before.tables)) {
    const target = after.tables[key]

    if (
      !target ||
      !table.columns._order ||
      !table.columns._parent_id ||
      !table.columns.id?.primaryKey ||
      !target.columns.id?.primaryKey
    ) {
      continue
    }

    if (table.columns._uuid || !target.columns._uuid) {
      continue
    }

    const logical = table.columns.id
    const destination = target.columns._uuid

    if (
      !['integer', 'numeric', 'text', 'varchar'].includes(logical.type) ||
      logical.type !== destination.type
    ) {
      throw new Error(
        `Cannot migrate row IDs in ${key}: the public ID type also changed. Migrate those changes separately.`,
      )
    }

    conversions.set(key, {
      newType: target.columns.id.type,
      oldType: table.columns.id.type,
    })
    const columns = snapshot.tables[key].columns

    columns.id = structuredClone(target.columns.id)
    columns._uuid = structuredClone(target.columns._uuid)

    const rowIDIndex = getArrayRowIDIndex({ table, target })
    if (rowIDIndex) {
      // The normal migration may remove a relation that still owns the final index name.
      if (previousNames.has(relationKey({ name: rowIDIndex.name, schema: table.schema }))) {
        rowIDIndex.name = reserve({ prefix: '__payload_row_id_idx_', schema: table.schema })
      }
      snapshot.tables[key].indexes[rowIDIndex.name] = rowIDIndex
    }
  }

  if (!conversions.size) {
    return { snapshot }
  }

  // Drizzle omits schemaTo for targets in public, regardless of the source schema.
  const getKey = ({ name, schema }: { name: string; schema?: string }) =>
    before.dialect === 'postgresql' ? `${schema || 'public'}.${name}` : name
  const rebuilt = new Set(conversions.keys())
  const remappedForeignKeyColumns = new Set<string>()

  // Include the full inbound ownership graph. Otherwise dropping an old parent
  // could cascade into a table that has not yet been copied.
  let hasAddedTable = true

  while (hasAddedTable) {
    hasAddedTable = false
    for (const [key, table] of Object.entries(before.tables)) {
      for (const foreignKey of Object.values(table.foreignKeys)) {
        const target = getKey({
          name: foreignKey.tableTo,
          schema: foreignKey.schemaTo,
        })

        if (rebuilt.has(target) && !rebuilt.has(key)) {
          rebuilt.add(key)
          hasAddedTable = true
        }
        if (conversions.has(target)) {
          if (foreignKey.columnsFrom.length !== 1 || foreignKey.columnsTo[0] !== 'id') {
            throw new Error(`Cannot automatically migrate composite row references in ${key}.`)
          }
          const column = snapshot.tables[key].columns[foreignKey.columnsFrom[0]]
          remappedForeignKeyColumns.add(`${key}\0${column.name}`)

          column.type =
            snapshot.tables[target].columns.id.type === 'serial'
              ? 'integer'
              : snapshot.tables[target].columns.id.type
        }
      }
    }
  }

  // Parent-first copying also handles immediate FK checks and RESTRICT actions.
  const ordered: string[] = []
  const visiting = new Set<string>()
  const visit = ({ key }: { key: string }) => {
    if (ordered.includes(key)) {
      return
    }
    if (visiting.has(key)) {
      throw new Error(
        `Row ID migration contains a foreign-key cycle at ${key}; write a custom migration.`,
      )
    }
    visiting.add(key)
    const table = before.tables[key]

    for (const foreignKey of Object.values(table.foreignKeys)) {
      const target = getKey({ name: foreignKey.tableTo, schema: foreignKey.schemaTo })

      if (rebuilt.has(target)) {
        const remappedColumn = foreignKey.columnsTo.find((name) =>
          remappedForeignKeyColumns.has(`${target}\0${name}`),
        )
        if (remappedColumn) {
          throw new Error(
            `Table ${key} references ${target}.${remappedColumn}, which also references a converted row ID. Write a custom migration to preserve this reference.`,
          )
        }
        visit({ key: target })
      }
    }
    visiting.delete(key)
    ordered.push(key)
  }

  for (const key of rebuilt) {
    visit({ key })
  }

  const tables: RowIDMigrationPlan['tables'] = ordered.map((key) => {
    const table = snapshot.tables[key]

    if (
      Object.keys(table.compositePrimaryKeys ?? {}).length ||
      Object.keys(table.uniqueConstraints ?? {}).length
    ) {
      throw new Error(
        `Row ID migration in ${key} has custom key constraints; write a custom migration.`,
      )
    }

    return {
      name: table.name,
      columns: Object.values(table.columns).map(({ name }) => name),
      conversion: conversions.get(key),
      foreignKeys: Object.values(table.foreignKeys).flatMap((foreignKey) => {
        const target = getKey({
          name: foreignKey.tableTo,
          schema: foreignKey.schemaTo,
        })

        return conversions.has(target) ? [{ column: foreignKey.columnsFrom[0], target }] : []
      }),
      key,
      knownIndexes: Object.keys(before.tables[key].indexes),
      mapping: reserve({ prefix: '__payload_row_map_', schema: table.schema }),
      schema: table.schema,
      serialColumns: Object.values(table.columns)
        .filter(({ type }) => type === 'serial')
        .map(({ name }) => name),
      temporary: reserve({ prefix: '__payload_rows_', schema: table.schema }),
    }
  })
  const clones = structuredClone(snapshot)

  clones.tables = {}
  const withoutIndexes = structuredClone(snapshot)

  for (const plan of tables) {
    const table = structuredClone(snapshot.tables[plan.key])

    table.name = plan.temporary
    table.indexes = {}
    withoutIndexes.tables[plan.key].indexes = {}
    for (const foreignKey of Object.values(table.foreignKeys)) {
      foreignKey.tableFrom = plan.temporary
      const target = getKey({ name: foreignKey.tableTo, schema: foreignKey.schemaTo })
      const rebuiltTarget = tables.find(({ key }) => key === target)

      if (rebuiltTarget) {
        foreignKey.tableTo = rebuiltTarget.temporary
      }
    }
    const key =
      before.dialect === 'postgresql' ? `${table.schema || 'public'}.${table.name}` : table.name

    clones.tables[key] = table
  }
  const empty = { ...structuredClone(before), tables: {} }
  // Drizzle also emits unrelated views/roles in snapshots. They already exist.
  for (const key of ['views', 'policies']) {
    if (key in empty) {
      empty[key] = {}
      clones[key] = {}
    }
  }
  const createStatements = await generateMigration(empty as never, clones as never)
  const indexStatements = await generateMigration(withoutIndexes as never, snapshot as never)

  return {
    plan: {
      createStatements: createStatements.filter(
        (statement) => !/^PRAGMA foreign_keys/.test(statement),
      ),
      dialect: before.dialect === 'postgresql' ? 'postgresql' : 'sqlite',
      idType: adapter.idType === 'uuid' || adapter.idType === 'uuidv7' ? adapter.idType : 'number',
      indexStatements,
      tables,
    },
    snapshot,
  }
}

function getArrayRowIDIndex({ table, target }: { table: RowIDTable; target: RowIDTable }) {
  const index = Object.values(target.indexes).find(({ columns, isUnique, where }) => {
    const rowIDColumns =
      columns.length === 3 ? ['_parent_id', '_locale', '_uuid'] : ['_parent_id', '_uuid']
    return (
      isUnique &&
      !where &&
      columns.length === rowIDColumns.length &&
      columns.every((column, i) =>
        typeof column === 'string'
          ? column === rowIDColumns[i]
          : !column.isExpression && column.expression === rowIDColumns[i],
      )
    )
  })
  if (!index) {
    return
  }

  // Localization is applied by the next migration. The row ID index must match the current table.
  const rowIDIndex = structuredClone(index)
  if (table.columns._locale && !target.columns._locale) {
    const parent = rowIDIndex.columns[0]!
    rowIDIndex.columns.splice(
      1,
      0,
      typeof parent === 'string' ? '_locale' : { ...parent, expression: '_locale' },
    )
  } else if (!table.columns._locale && rowIDIndex.columns.length === 3) {
    rowIDIndex.columns.splice(1, 1)
  }
  return rowIDIndex
}
