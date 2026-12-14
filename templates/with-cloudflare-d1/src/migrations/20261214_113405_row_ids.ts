import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'
import { migrateSQLRowIDs } from '@payloadcms/db-d1-sqlite/migration-utils'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await migrateSQLRowIDs({
    db,
    plan: {
      createStatements: [
        'CREATE TABLE `__payload_rows_1` (\n\t`_order` integer NOT NULL,\n\t`_parent_id` integer NOT NULL,\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`created_at` text,\n\t`expires_at` text NOT NULL,\n\t`_uuid` text NOT NULL,\n\tFOREIGN KEY (`_parent_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade\n);\n',
      ],
      dialect: 'sqlite',
      idType: 'number',
      indexStatements: [
        'CREATE INDEX `users_sessions_order_idx` ON `users_sessions` (`_order`);',
        'CREATE INDEX `users_sessions_parent_id_idx` ON `users_sessions` (`_parent_id`);',
        'CREATE UNIQUE INDEX `users_sessions_parent_uuid_idx` ON `users_sessions` (`_parent_id`,`_uuid`);',
      ],
      tables: [
        {
          name: 'users_sessions',
          columns: ['_order', '_parent_id', 'id', 'created_at', 'expires_at', '_uuid'],
          conversion: {
            newType: 'integer',
            oldType: 'text',
          },
          foreignKeys: [],
          key: 'users_sessions',
          knownIndexes: ['users_sessions_order_idx', 'users_sessions_parent_id_idx'],
          mapping: '__payload_row_map_0',
          serialColumns: [],
          temporary: '__payload_rows_1',
        },
      ],
    },
  })
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // Migration code
}
