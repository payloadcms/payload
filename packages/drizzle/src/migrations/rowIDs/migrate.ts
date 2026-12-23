import type { SQL } from 'drizzle-orm'

import { sql } from 'drizzle-orm'
import { v4 as uuidv4, v7 as uuidv7 } from 'uuid'

import type { D1BatchClient } from '../../sqlite/prepareD1Statements.js'
import type { SQLiteRowsDatabase } from '../../sqlite/readSQLiteRows.js'
import type { RowIDMigrationPlan } from './types.js'

import { prepareD1Statements } from '../../sqlite/prepareD1Statements.js'
import { readSQLiteRows } from '../../sqlite/readSQLiteRows.js'

type MigrationDatabase = SQLiteRowsDatabase & {
  $client?: D1BatchClient
  batch?: (queries: unknown[]) => Promise<unknown>
  execute: (query: SQL) => Promise<{ rows: Record<string, unknown>[] } | Record<string, unknown>[]>
  run: (query: SQL) => unknown
  transaction?: (callback: (db: MigrationDatabase) => Promise<void>) => Promise<unknown>
}

/**
 * Rebuild the complete ownership graph while FK enforcement stays enabled.
 * New children reference new parents. Every row is copied before old tables are
 * dropped child-first, so CASCADE never reaches the replacement data.
 */
export async function migrateSQLRowIDs({
  db: inputDB,
  plan,
}: {
  db: unknown
  plan: RowIDMigrationPlan
}): Promise<void> {
  const db = inputDB as MigrationDatabase

  if (!plan.tables.length) {
    return
  }

  if (typeof db.batch === 'function') {
    const statements = await buildStatements({ db, plan })

    // libSQL and D1 batches are atomic. This also works when D1 forbids explicit
    // transaction control and changing PRAGMA foreign_keys.
    if (statements.length) {
      if (typeof db.$client?.prepare === 'function') {
        await db.$client.batch(prepareD1Statements({ client: db.$client, statements }))
      } else {
        await db.batch(statements.map((statement) => db.run(statement)))
      }
    }
  } else if (typeof db.transaction === 'function') {
    await db.transaction(async (transaction) => {
      const statements = await buildStatements({ db: transaction, plan })

      for (const statement of statements) {
        if (plan.dialect === 'postgresql') {
          await transaction.execute(statement)
        } else {
          await transaction.run(statement)
        }
      }
    })
  } else {
    throw new Error('Row ID conversion requires an atomic database batch or transaction.')
  }
}

async function buildStatements({ db, plan }: { db: MigrationDatabase; plan: RowIDMigrationPlan }) {
  let sourceTables = 0
  let destinationTables = 0

  const conversionTables = plan.tables.filter((table) => table.conversion)
  const sqliteColumns =
    plan.dialect === 'sqlite'
      ? await readSQLiteRows({
          db,
          statements: conversionTables.map(
            (table) => sql`PRAGMA table_info(${sql.identifier(table.name)})`,
          ),
        })
      : []

  for (const [index, table] of conversionTables.entries()) {
    let columns: { name: string }[]

    if (plan.dialect === 'postgresql') {
      const result = await db.execute(
        sql`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = ${table.schema || 'public'} AND table_name = ${table.name}`,
      )

      columns = (Array.isArray(result) ? result : result.rows) as { name: string }[]
    } else {
      columns = sqliteColumns[index] as { name: string }[]
    }
    if (!columns.some(({ name }) => name === 'id')) {
      throw new Error(
        `Row ID migration cannot find table ${table.name}. Restore the expected schema before migrating.`,
      )
    }
    const hasUUID = columns.some(({ name }) => name === '_uuid')

    if (hasUUID) {
      destinationTables++
    } else {
      sourceTables++
    }
  }
  if (!sourceTables) {
    return []
  }
  if (destinationTables) {
    throw new Error(
      'Incomplete SQL row ID conversion detected. Restore a backup or write a repair migration before proceeding.',
    )
  }

  if (plan.dialect === 'sqlite') {
    const [settings] = await db.all(sql`PRAGMA foreign_keys`)

    if (settings?.foreign_keys !== 1) {
      throw new Error('Enable SQLite foreign-key enforcement before migrating row IDs.')
    }
  }

  await assertNoExternalReferences({ db, plan })

  // Compare the actual replacement ACL inside the transaction. Replaying grants
  // alone could restore default privileges revoked on the original table.
  if (plan.dialect === 'postgresql') {
    for (const statement of plan.createStatements) {
      await db.execute(sql.raw(statement))
    }
  }

  const sqliteObjects =
    plan.dialect === 'sqlite'
      ? await readSQLiteRows({
          db,
          statements: plan.tables.flatMap((table) => [
            sql`SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ${table.name}`,
            sql`PRAGMA index_list(${sql.identifier(table.name)})`,
          ]),
        })
      : []

  // Snapshot-based rebuilds must not silently discard database objects that
  // were installed outside the Payload schema/migration snapshot.
  for (const [index, table] of plan.tables.entries()) {
    if (plan.dialect === 'postgresql') {
      // Whole-row policy expressions can read IDs without a column dependency in pg_depend.
      const remapsIDs = Boolean(table.conversion || table.foreignKeys.length)
      const result = await db.execute(sql`
        SELECT
          (${remapsIDs} AND EXISTS(SELECT 1 FROM pg_policy WHERE polrelid = relation.oid)) AS has_remapped_policy,
          EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid = relation.oid AND NOT tgisinternal) AS has_triggers,
          relation.relowner <> replacement.relowner
            OR NOT (original_acl @> replacement_acl AND original_acl <@ replacement_acl)
            OR relation.relrowsecurity <> replacement.relrowsecurity
            OR relation.relforcerowsecurity <> replacement.relforcerowsecurity
            OR ARRAY(
              SELECT ROW(polname, polcmd, polpermissive, polroles,
                pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid))
              FROM pg_policy WHERE polrelid = relation.oid ORDER BY polname
            ) IS DISTINCT FROM ARRAY(
              SELECT ROW(polname, polcmd, polpermissive, polroles,
                pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid))
              FROM pg_policy WHERE polrelid = replacement.oid ORDER BY polname
            )
            OR EXISTS(SELECT 1 FROM pg_attribute original_column
              JOIN pg_attribute replacement_column
                ON replacement_column.attrelid = replacement.oid
                AND replacement_column.attname = original_column.attname
              WHERE original_column.attrelid = relation.oid AND original_column.attnum > 0
                AND NOT original_column.attisdropped
                AND original_column.attacl IS DISTINCT FROM replacement_column.attacl)
            OR EXISTS(
              WITH owned AS (
                SELECT attribute.attrelid, attribute.attname, seq.relowner,
                  COALESCE(seq.relacl, acldefault('s', seq.relowner)) AS acl
                FROM pg_depend dep
                JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S'
                JOIN pg_attribute attribute ON attribute.attrelid = dep.refobjid
                  AND attribute.attnum = dep.refobjsubid AND NOT attribute.attisdropped
                WHERE dep.refobjid IN (relation.oid, replacement.oid)
                  AND dep.classid = 'pg_class'::regclass AND dep.refclassid = 'pg_class'::regclass
                  AND dep.deptype IN ('a', 'i') AND dep.refobjsubid > 0
              )
              SELECT 1 FROM (SELECT * FROM owned WHERE attrelid = relation.oid) old_seq
              FULL JOIN (SELECT * FROM owned WHERE attrelid = replacement.oid) new_seq USING (attname)
              WHERE CASE
                WHEN new_seq.attrelid IS NULL THEN NOT (${Boolean(table.conversion && !table.serialColumns.includes('id'))} AND old_seq.attname = 'id')
                WHEN old_seq.attrelid IS NULL THEN
                  NOT (${Boolean(table.conversion && table.serialColumns.includes('id'))} AND new_seq.attname = 'id')
                  OR new_seq.relowner <> replacement.relowner
                  OR EXISTS(SELECT 1 FROM aclexplode(new_seq.acl)
                    WHERE grantee <> new_seq.relowner AND (privilege_type <> 'USAGE' OR is_grantable))
                  OR ARRAY(
                    SELECT grantee FROM aclexplode(replacement_acl)
                    WHERE privilege_type = 'INSERT' AND grantee <> replacement.relowner
                    UNION
                    SELECT grantee FROM pg_attribute col CROSS JOIN LATERAL aclexplode(col.attacl)
                    WHERE col.attrelid = replacement.oid AND NOT col.attisdropped
                      AND privilege_type = 'INSERT' AND grantee <> replacement.relowner
                    ORDER BY 1
                  ) IS DISTINCT FROM ARRAY(
                    SELECT DISTINCT grantee FROM aclexplode(new_seq.acl)
                    WHERE grantee <> new_seq.relowner ORDER BY 1
                  )
                ELSE old_seq.relowner <> new_seq.relowner
                  OR NOT (old_seq.acl @> new_seq.acl AND old_seq.acl <@ new_seq.acl)
              END
            ) AS grants_changed,
          EXISTS(SELECT 1 FROM pg_index idx JOIN pg_class index_relation ON index_relation.oid = idx.indexrelid
            WHERE idx.indrelid = relation.oid AND NOT idx.indisprimary
              AND ${
                table.knownIndexes.length
                  ? sql`index_relation.relname NOT IN (${sql.join(
                      table.knownIndexes.map((name) => sql`${name}`),
                      sql`, `,
                    )})`
                  : sql`true`
              }) AS has_indexes
        FROM pg_class relation JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
        JOIN pg_class replacement ON replacement.relnamespace = namespace.oid
          AND replacement.relname = ${table.temporary}
        CROSS JOIN LATERAL (
          SELECT COALESCE(relation.relacl, acldefault('r', relation.relowner)) AS original_acl,
            COALESCE(replacement.relacl, acldefault('r', replacement.relowner)) AS replacement_acl
        ) grants
        WHERE namespace.nspname = ${table.schema || 'public'} AND relation.relname = ${table.name}
      `)
      const rows = Array.isArray(result) ? result : result.rows

      if (rows.some((row) => row.has_triggers || row.has_indexes)) {
        throw new Error(
          `Table ${table.name} has custom triggers or indexes. Write a custom row ID migration to preserve them.`,
        )
      }
      if (rows.some((row) => row.has_remapped_policy)) {
        throw new Error(
          `Table ${table.name} has row-level security policies that may change meaning when IDs are remapped. Write a custom row ID migration to preserve them.`,
        )
      }
      if (rows.length !== 1 || rows[0].grants_changed) {
        throw new Error(
          `Table ${table.name} would change ownership, grants, column privileges, row-level security or serial sequences. Write a custom row ID migration to preserve them.`,
        )
      }
    } else {
      const triggers = sqliteObjects[index * 2]
      const indexes = sqliteObjects[index * 2 + 1]

      if (
        triggers.length ||
        indexes.some(
          (index) => index.origin === 'c' && !table.knownIndexes.includes(index.name as string),
        )
      ) {
        throw new Error(
          `Table ${table.name} has custom triggers or indexes. Write a custom row ID migration to preserve them.`,
        )
      }
    }
  }

  const statements = []
  const tableSQL = ({ name, schema }: { name: string; schema?: string }) =>
    schema ? sql`${sql.identifier(schema)}.${sql.identifier(name)}` : sql`${sql.identifier(name)}`
  const storageType = ({ type }: { type: string }) => {
    if (plan.dialect === 'sqlite' && type === 'text(36)') {
      return sql.raw('text')
    }
    if (!['integer', 'numeric', 'serial', 'text', 'uuid', 'varchar'].includes(type)) {
      throw new Error(`Unsupported row ID storage type: ${type}`)
    }
    return sql.raw(
      type === 'serial' ? 'integer' : plan.dialect === 'sqlite' && type === 'uuid' ? 'text' : type,
    )
  }

  const sqliteIDs =
    plan.dialect === 'sqlite' && plan.idType !== 'number'
      ? await readSQLiteRows({
          db,
          statements: conversionTables.map((table) => sql`SELECT id FROM ${tableSQL(table)}`),
        })
      : []

  for (const [index, table] of conversionTables.entries()) {
    const { newType, oldType } = table.conversion!
    const mapping = tableSQL({ name: table.mapping, schema: table.schema })
    const source = tableSQL(table)

    statements.push(
      sql`CREATE TABLE ${mapping} (old_id ${storageType({ type: oldType })} PRIMARY KEY, new_id ${storageType({ type: newType })} NOT NULL UNIQUE)`,
    )
    if (plan.idType === 'number') {
      statements.push(
        sql`INSERT INTO ${mapping} SELECT id, row_number() OVER (ORDER BY id) FROM ${source}`,
      )
    } else {
      const query = sql`SELECT id FROM ${source}`
      const result = plan.dialect === 'postgresql' ? await db.execute(query) : sqliteIDs[index]
      const rows = (Array.isArray(result) ? result : result.rows) as { id: number | string }[]

      // Stay below D1's bind-parameter limit, including numeric custom public IDs.
      for (let offset = 0; offset < rows.length; offset += 40) {
        const values = rows
          .slice(offset, offset + 40)
          .map(({ id }) => sql`(${id}, ${plan.idType === 'uuidv7' ? uuidv7() : uuidv4()})`)

        statements.push(
          sql`INSERT INTO ${mapping} (old_id, new_id) VALUES ${sql.join(values, sql`, `)}`,
        )
      }
    }
  }

  if (plan.dialect === 'sqlite') {
    statements.push(...plan.createStatements.map((statement) => sql.raw(statement)))
  }
  for (const table of plan.tables) {
    const expressions = table.columns.map((column) => {
      if (column === 'id' && table.conversion) {
        return sql`(SELECT new_id FROM ${tableSQL({ name: table.mapping, schema: table.schema })} WHERE old_id = source.id)`
      }
      if (column === '_uuid' && table.conversion) {
        return sql`source.id`
      }
      const reference = table.foreignKeys.find((key) => key.column === column)

      if (reference) {
        const parent = plan.tables.find(({ key }) => key === reference.target)

        return sql`(SELECT new_id FROM ${tableSQL({ name: parent.mapping, schema: parent.schema })} WHERE old_id = source.${sql.identifier(column)})`
      }
      return sql`source.${sql.identifier(column)}`
    })

    statements.push(
      sql`INSERT INTO ${tableSQL({ name: table.temporary, schema: table.schema })} (${sql.join(
        table.columns.map((column) => sql.identifier(column)),
        sql`, `,
      )}) SELECT ${sql.join(expressions, sql`, `)} FROM ${tableSQL(table)} AS source`,
    )
  }

  for (const table of [...plan.tables].reverse()) {
    statements.push(sql`DROP TABLE ${tableSQL(table)}`)
  }
  for (const table of plan.tables) {
    statements.push(
      sql`ALTER TABLE ${tableSQL({ name: table.temporary, schema: table.schema })} RENAME TO ${sql.identifier(table.name)}`,
    )
    if (plan.dialect === 'postgresql') {
      for (const column of table.serialColumns) {
        // Explicitly copied IDs must not collide with the sequence's next value.
        const qualifiedName = `${table.schema ? `"${table.schema.replaceAll('"', '""')}".` : ''}"${table.name.replaceAll('"', '""')}"`

        statements.push(
          sql`SELECT setval(pg_get_serial_sequence(${qualifiedName}, ${column}), COALESCE((SELECT max(${sql.identifier(column)}) FROM ${tableSQL(table)}), 1), EXISTS(SELECT 1 FROM ${tableSQL(table)}))`,
        )
      }
    }
  }
  statements.push(...plan.indexStatements.map((statement) => sql.raw(statement)))
  for (const table of plan.tables) {
    if (table.conversion) {
      statements.push(sql`DROP TABLE ${tableSQL({ name: table.mapping, schema: table.schema })}`)
    }
  }
  return statements
}

async function assertNoExternalReferences({
  db,
  plan,
}: {
  db: MigrationDatabase
  plan: RowIDMigrationPlan
}) {
  const fail = ({ source, target }: { source: string; target: string }): never => {
    throw new Error(
      `SQL row ID migration detected schema drift: table "${source}" references "${target}" but is outside the migration plan. ` +
        'No tables have been rebuilt. Define custom tables and foreign keys through beforeSchemaInit or afterSchemaInit and keep the previous migration snapshot consistent with the database, or write a custom migration to preserve these references. ' +
        'See https://payloadcms.com/docs/database/migrations#custom-database-schema',
    )
  }

  if (plan.dialect === 'postgresql') {
    const result = await db.execute(sql`
      SELECT source_namespace.nspname AS source_schema, source.relname AS source_name,
        target_namespace.nspname AS target_schema, target.relname AS target_name
      FROM pg_constraint constraint_definition
      JOIN pg_class source ON source.oid = constraint_definition.conrelid
      JOIN pg_namespace source_namespace ON source_namespace.oid = source.relnamespace
      JOIN pg_class target ON target.oid = constraint_definition.confrelid
      JOIN pg_namespace target_namespace ON target_namespace.oid = target.relnamespace
      WHERE constraint_definition.contype = 'f' AND (${sql.join(
        plan.tables.map(
          (table) =>
            sql`(target_namespace.nspname = ${table.schema || 'public'} AND target.relname = ${table.name})`,
        ),
        sql` OR `,
      )})
    `)
    const references = (Array.isArray(result) ? result : result.rows) as {
      source_name: string
      source_schema: string
      target_name: string
      target_schema: string
    }[]

    for (const reference of references) {
      if (
        !plan.tables.some(
          (table) =>
            (table.schema || 'public') === reference.source_schema &&
            table.name === reference.source_name,
        )
      ) {
        fail({
          source: `${reference.source_schema}.${reference.source_name}`,
          target: `${reference.target_schema}.${reference.target_name}`,
        })
      }
    }
  }

  if (plan.dialect === 'sqlite') {
    // SQLite identifiers are case-insensitive only for ASCII letters.
    const foldASCII = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    const rebuiltTables = new Set(plan.tables.map(({ name }) => foldASCII(name)))
    const tables = await db.all(sql`SELECT name FROM sqlite_master WHERE type = 'table'`)
    const externalTables = tables.filter((table) => {
      const name = foldASCII(table.name as string)

      // D1 exposes protected internal tables in sqlite_master but forbids inspecting them.
      const isD1Internal = typeof db.$client?.prepare === 'function' && name.startsWith('_cf_')

      return !isD1Internal && !rebuiltTables.has(name)
    })
    const references = await readSQLiteRows({
      db,
      statements: externalTables.map(
        (table) => sql`PRAGMA foreign_key_list(${sql.identifier(table.name as string)})`,
      ),
    })

    for (const [index, table] of externalTables.entries()) {
      for (const reference of references[index]) {
        const target = reference.table as string

        if (rebuiltTables.has(foldASCII(target))) {
          fail({ source: table.name as string, target })
        }
      }
    }
  }
}
