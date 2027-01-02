import type { MigrateUpArgs, MigrateDownArgs} from '@payloadcms/db-sqlite';
import { sql } from '@payloadcms/db-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`row_id_storage_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`row_id_storage_items_order_idx\` ON \`row_id_storage_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_items_parent_id_idx\` ON \`row_id_storage_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`row_id_storage_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`row_id_storage_blocks_content_order_idx\` ON \`row_id_storage_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_blocks_content_parent_id_idx\` ON \`row_id_storage_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_blocks_content_path_idx\` ON \`row_id_storage_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`row_id_storage_numeric_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` numeric PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`row_id_storage_numeric_items_order_idx\` ON \`row_id_storage_numeric_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_numeric_items_parent_id_idx\` ON \`row_id_storage_numeric_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`row_id_storage\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`row_id_storage_updated_at_idx\` ON \`row_id_storage\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_created_at_idx\` ON \`row_id_storage\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`versioned_row_id_storage_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`versioned_row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_items_order_idx\` ON \`versioned_row_id_storage_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_items_parent_id_idx\` ON \`versioned_row_id_storage_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`versioned_row_id_storage_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`versioned_row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_blocks_content_order_idx\` ON \`versioned_row_id_storage_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_blocks_content_parent_id_idx\` ON \`versioned_row_id_storage_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_blocks_content_path_idx\` ON \`versioned_row_id_storage_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`versioned_row_id_storage_numeric_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` numeric PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`versioned_row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_numeric_items_order_idx\` ON \`versioned_row_id_storage_numeric_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_numeric_items_parent_id_idx\` ON \`versioned_row_id_storage_numeric_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`versioned_row_id_storage\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_updated_at_idx\` ON \`versioned_row_id_storage\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_storage_created_at_idx\` ON \`versioned_row_id_storage\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`_versioned_row_id_storage_v_version_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`label\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_versioned_row_id_storage_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_version_items_order_idx\` ON \`_versioned_row_id_storage_v_version_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_version_items_parent_id_idx\` ON \`_versioned_row_id_storage_v_version_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_versioned_row_id_storage_v_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`label\` text,
    \`_uuid\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_versioned_row_id_storage_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_blocks_content_order_idx\` ON \`_versioned_row_id_storage_v_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_blocks_content_parent_id_idx\` ON \`_versioned_row_id_storage_v_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_blocks_content_path_idx\` ON \`_versioned_row_id_storage_v_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`_versioned_row_id_storage_v_version_numeric_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`_uuid\` numeric,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_versioned_row_id_storage_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_version_numeric_items_order_idx\` ON \`_versioned_row_id_storage_v_version_numeric_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_version_numeric_items_parent_id_idx\` ON \`_versioned_row_id_storage_v_version_numeric_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_versioned_row_id_storage_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`versioned_row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_parent_idx\` ON \`_versioned_row_id_storage_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_version_version_updated_at_idx\` ON \`_versioned_row_id_storage_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_version_version_created_at_idx\` ON \`_versioned_row_id_storage_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_created_at_idx\` ON \`_versioned_row_id_storage_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_storage_v_updated_at_idx\` ON \`_versioned_row_id_storage_v\` (\`updated_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`write_input_blocks_content_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`settings_label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`write_input_blocks_content\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`write_input_blocks_content_items_order_idx\` ON \`write_input_blocks_content_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`write_input_blocks_content_items_parent_id_idx\` ON \`write_input_blocks_content_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`write_input_blocks_content_items_locales\` (
    \`translations_label\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` text NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`write_input_blocks_content_items\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`write_input_blocks_content_items_locales_locale_parent_id_un\` ON \`write_input_blocks_content_items_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`write_input_blocks_content_items_locales_parent_id_idx\` ON \`write_input_blocks_content_items_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`write_input_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`write_input\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`write_input_blocks_content_order_idx\` ON \`write_input_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`write_input_blocks_content_parent_id_idx\` ON \`write_input_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`write_input_blocks_content_path_idx\` ON \`write_input_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`write_input\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`write_input_updated_at_idx\` ON \`write_input\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`write_input_created_at_idx\` ON \`write_input\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`_write_input_v_blocks_content_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`settings_label\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_write_input_v_blocks_content\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_write_input_v_blocks_content_items_order_idx\` ON \`_write_input_v_blocks_content_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_blocks_content_items_parent_id_idx\` ON \`_write_input_v_blocks_content_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_write_input_v_blocks_content_items_locales\` (
    \`translations_label\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_write_input_v_blocks_content_items\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`_write_input_v_blocks_content_items_locales_locale_parent_id\` ON \`_write_input_v_blocks_content_items_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_blocks_content_items_locales_parent_id_idx\` ON \`_write_input_v_blocks_content_items_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_write_input_v_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`_uuid\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_write_input_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_write_input_v_blocks_content_order_idx\` ON \`_write_input_v_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_blocks_content_parent_id_idx\` ON \`_write_input_v_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_blocks_content_path_idx\` ON \`_write_input_v_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`_write_input_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_title\` text,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`write_input\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_write_input_v_parent_idx\` ON \`_write_input_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_version_version_updated_at_idx\` ON \`_write_input_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_version_version_created_at_idx\` ON \`_write_input_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_created_at_idx\` ON \`_write_input_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_write_input_v_updated_at_idx\` ON \`_write_input_v\` (\`updated_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`no_time_stamps\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text
  );
  `)
  await db.run(sql`CREATE TABLE \`categories\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text,
    \`simple_id\` integer,
    \`hideout_camera1_time1_image_id\` integer,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft',
    FOREIGN KEY (\`simple_id\`) REFERENCES \`simple\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`hideout_camera1_time1_image_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`categories_simple_idx\` ON \`categories\` (\`simple_id\`);`)
  await db.run(
    sql`CREATE UNIQUE INDEX \`categories_hideout_camera1_hideout_camera1_time1_image_idx\` ON \`categories\` (\`hideout_camera1_time1_image_id\`);`,
  )
  await db.run(sql`CREATE INDEX \`categories_updated_at_idx\` ON \`categories\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`categories_created_at_idx\` ON \`categories\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`categories__status_idx\` ON \`categories\` (\`_status\`);`)
  await db.run(sql`CREATE TABLE \`_categories_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_title\` text,
    \`version_simple_id\` integer,
    \`version_hideout_camera1_time1_image_id\` integer,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`categories\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`version_simple_id\`) REFERENCES \`simple\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`version_hideout_camera1_time1_image_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_categories_v_parent_idx\` ON \`_categories_v\` (\`parent_id\`);`)
  await db.run(
    sql`CREATE INDEX \`_categories_v_version_version_simple_idx\` ON \`_categories_v\` (\`version_simple_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_version_hideout_camera1_version_hideout_ca_idx\` ON \`_categories_v\` (\`version_hideout_camera1_time1_image_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_version_version_updated_at_idx\` ON \`_categories_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_version_version_created_at_idx\` ON \`_categories_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_version_version__status_idx\` ON \`_categories_v\` (\`version__status\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_created_at_idx\` ON \`_categories_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_updated_at_idx\` ON \`_categories_v\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_snapshot_idx\` ON \`_categories_v\` (\`snapshot\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_v_published_locale_idx\` ON \`_categories_v\` (\`published_locale\`);`,
  )
  await db.run(sql`CREATE INDEX \`_categories_v_latest_idx\` ON \`_categories_v\` (\`latest\`);`)
  await db.run(sql`CREATE TABLE \`simple\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text\` text,
    \`number\` numeric,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`simple_updated_at_idx\` ON \`simple\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`simple_created_at_idx\` ON \`simple\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`draft_with_array_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text1\` text,
    \`text2\` text,
    \`text3\` text,
    \`text4\` text,
    \`text5\` text,
    \`text6\` text,
    \`text7\` text,
    \`text8\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`draft_with_array\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`draft_with_array_items_order_idx\` ON \`draft_with_array_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`draft_with_array_items_parent_id_idx\` ON \`draft_with_array_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`draft_with_array_items_with_defaults\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text1\` text DEFAULT 'default1',
    \`text2\` text DEFAULT 'default2',
    \`text3\` text DEFAULT 'default3',
    \`text4\` text DEFAULT 'default4',
    \`text5\` text DEFAULT 'default5',
    \`text6\` text DEFAULT 'default6',
    \`text7\` text DEFAULT 'default7',
    \`text8\` text DEFAULT 'default8',
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`draft_with_array\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`draft_with_array_items_with_defaults_order_idx\` ON \`draft_with_array_items_with_defaults\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`draft_with_array_items_with_defaults_parent_id_idx\` ON \`draft_with_array_items_with_defaults\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`draft_with_array\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft'
  );
  `)
  await db.run(
    sql`CREATE INDEX \`draft_with_array_updated_at_idx\` ON \`draft_with_array\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`draft_with_array_created_at_idx\` ON \`draft_with_array\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`draft_with_array__status_idx\` ON \`draft_with_array\` (\`_status\`);`,
  )
  await db.run(sql`CREATE TABLE \`_draft_with_array_v_version_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text1\` text,
    \`text2\` text,
    \`text3\` text,
    \`text4\` text,
    \`text5\` text,
    \`text6\` text,
    \`text7\` text,
    \`text8\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_draft_with_array_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_version_items_order_idx\` ON \`_draft_with_array_v_version_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_version_items_parent_id_idx\` ON \`_draft_with_array_v_version_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_draft_with_array_v_version_items_with_defaults\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text1\` text DEFAULT 'default1',
    \`text2\` text DEFAULT 'default2',
    \`text3\` text DEFAULT 'default3',
    \`text4\` text DEFAULT 'default4',
    \`text5\` text DEFAULT 'default5',
    \`text6\` text DEFAULT 'default6',
    \`text7\` text DEFAULT 'default7',
    \`text8\` text DEFAULT 'default8',
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_draft_with_array_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_version_items_with_defaults_order_idx\` ON \`_draft_with_array_v_version_items_with_defaults\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_version_items_with_defaults_parent_id_idx\` ON \`_draft_with_array_v_version_items_with_defaults\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_draft_with_array_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`draft_with_array\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_parent_idx\` ON \`_draft_with_array_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_version_version_updated_at_idx\` ON \`_draft_with_array_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_version_version_created_at_idx\` ON \`_draft_with_array_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_version_version__status_idx\` ON \`_draft_with_array_v\` (\`version__status\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_created_at_idx\` ON \`_draft_with_array_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_updated_at_idx\` ON \`_draft_with_array_v\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_snapshot_idx\` ON \`_draft_with_array_v\` (\`snapshot\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_published_locale_idx\` ON \`_draft_with_array_v\` (\`published_locale\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_draft_with_array_v_latest_idx\` ON \`_draft_with_array_v\` (\`latest\`);`,
  )
  await db.run(sql`CREATE TABLE \`simple_localized\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`number\` numeric,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`simple_localized_updated_at_idx\` ON \`simple_localized\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`simple_localized_created_at_idx\` ON \`simple_localized\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`simple_localized_locales\` (
    \`text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`simple_localized\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`simple_localized_locales_locale_parent_id_unique\` ON \`simple_localized_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`simple_localized_locales_parent_id_idx\` ON \`simple_localized_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`categories_custom_id\` (
    \`id\` numeric PRIMARY KEY NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft'
  );
  `)
  await db.run(
    sql`CREATE INDEX \`categories_custom_id_updated_at_idx\` ON \`categories_custom_id\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`categories_custom_id_created_at_idx\` ON \`categories_custom_id\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`categories_custom_id__status_idx\` ON \`categories_custom_id\` (\`_status\`);`,
  )
  await db.run(sql`CREATE TABLE \`_categories_custom_id_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` numeric,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`categories_custom_id\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_parent_idx\` ON \`_categories_custom_id_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_version_version_updated_at_idx\` ON \`_categories_custom_id_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_version_version_created_at_idx\` ON \`_categories_custom_id_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_version_version__status_idx\` ON \`_categories_custom_id_v\` (\`version__status\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_created_at_idx\` ON \`_categories_custom_id_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_updated_at_idx\` ON \`_categories_custom_id_v\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_snapshot_idx\` ON \`_categories_custom_id_v\` (\`snapshot\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_published_locale_idx\` ON \`_categories_custom_id_v\` (\`published_locale\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_categories_custom_id_v_latest_idx\` ON \`_categories_custom_id_v\` (\`latest\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_blocks_block_fourth\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_fourth_order_idx\` ON \`posts_blocks_block_fourth\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_fourth_parent_id_idx\` ON \`posts_blocks_block_fourth\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_fourth_path_idx\` ON \`posts_blocks_block_fourth\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_blocks_block_third\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_third_order_idx\` ON \`posts_blocks_block_third\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_third_parent_id_idx\` ON \`posts_blocks_block_third\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_third_path_idx\` ON \`posts_blocks_block_third\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_array_with_i_ds\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`posts_array_with_i_ds_order_idx\` ON \`posts_array_with_i_ds\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_array_with_i_ds_parent_id_idx\` ON \`posts_array_with_i_ds\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_array_with_i_ds_locales\` (
    \`text_localized\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` text NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`posts_array_with_i_ds\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`posts_array_with_i_ds_locales_locale_parent_id_unique\` ON \`posts_array_with_i_ds_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_array_with_i_ds_locales_parent_id_idx\` ON \`posts_array_with_i_ds_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_array_with_i_ds_localized\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_locale\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`posts_array_with_i_ds_localized_order_idx\` ON \`posts_array_with_i_ds_localized\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_array_with_i_ds_localized_parent_id_idx\` ON \`posts_array_with_i_ds_localized\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_array_with_i_ds_localized_locale_idx\` ON \`posts_array_with_i_ds_localized\` (\`_locale\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_blocks_block_first\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_first_order_idx\` ON \`posts_blocks_block_first\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_first_parent_id_idx\` ON \`posts_blocks_block_first\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_blocks_block_first_path_idx\` ON \`posts_blocks_block_first\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text NOT NULL,
    \`category_id\` integer,
    \`category_custom_i_d_id\` numeric,
    \`text\` text,
    \`number\` numeric,
    \`number_default\` numeric DEFAULT 1,
    \`publish_date\` text,
    \`test_nested_group_nested_text1\` text,
    \`test_nested_group_nested_text2\` text,
    \`d1_d2_d3_d4\` text,
    \`has_transaction\` integer,
    \`throw_after_change\` integer DEFAULT false,
    \`group_text\` text,
    \`tab_text\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`category_id\`) REFERENCES \`categories\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`category_custom_i_d_id\`) REFERENCES \`categories_custom_id\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`posts_category_idx\` ON \`posts\` (\`category_id\`);`)
  await db.run(
    sql`CREATE INDEX \`posts_category_custom_i_d_idx\` ON \`posts\` (\`category_custom_i_d_id\`);`,
  )
  await db.run(sql`CREATE INDEX \`posts_updated_at_idx\` ON \`posts\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`posts_created_at_idx\` ON \`posts\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`posts_locales\` (
    \`localized\` text,
    \`test_nested_group_nested_localized_text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`posts_locales_locale_parent_id_unique\` ON \`posts_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_locales_parent_id_idx\` ON \`posts_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_numbers\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`number\` numeric,
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`posts_numbers_order_parent_idx\` ON \`posts_numbers\` (\`order\`,\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`posts_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`locale\` text,
    \`categories_id\` integer,
    \`categories_custom_id_id\` numeric,
    \`simple_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`categories_id\`) REFERENCES \`categories\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`categories_custom_id_id\`) REFERENCES \`categories_custom_id\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`simple_id\`) REFERENCES \`simple\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`posts_rels_order_idx\` ON \`posts_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`posts_rels_parent_idx\` ON \`posts_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`posts_rels_path_idx\` ON \`posts_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`posts_rels_locale_idx\` ON \`posts_rels\` (\`locale\`);`)
  await db.run(
    sql`CREATE INDEX \`posts_rels_categories_id_idx\` ON \`posts_rels\` (\`categories_id\`,\`locale\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_rels_categories_custom_id_id_idx\` ON \`posts_rels\` (\`categories_custom_id_id\`,\`locale\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`posts_rels_simple_id_idx\` ON \`posts_rels\` (\`simple_id\`,\`locale\`);`,
  )
  await db.run(sql`CREATE TABLE \`error_on_unnamed_fields\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`group_within_unnamed_tab_text\` text NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`error_on_unnamed_fields_updated_at_idx\` ON \`error_on_unnamed_fields\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`error_on_unnamed_fields_created_at_idx\` ON \`error_on_unnamed_fields\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`default_values_array\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`default_value\` text DEFAULT 'default value from database',
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`default_values\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`default_values_array_order_idx\` ON \`default_values_array\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`default_values_array_parent_id_idx\` ON \`default_values_array\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`default_values\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text,
    \`default_value\` text DEFAULT 'default value from database',
    \`group_default_value\` text DEFAULT 'default value from database',
    \`select\` text DEFAULT 'default',
    \`point\` text DEFAULT '{"type":"Point","coordinates":[10,20]}',
    \`escape\` text DEFAULT 'Thanks, we''re excited for you to join us.',
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`default_values_updated_at_idx\` ON \`default_values\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`default_values_created_at_idx\` ON \`default_values\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`relation_a\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text,
    \`rich_text\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`relation_a_updated_at_idx\` ON \`relation_a\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`relation_a_created_at_idx\` ON \`relation_a\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`relation_b\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text,
    \`relationship_id\` integer,
    \`rich_text\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`relationship_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`relation_b_relationship_idx\` ON \`relation_b\` (\`relationship_id\`);`,
  )
  await db.run(sql`CREATE INDEX \`relation_b_updated_at_idx\` ON \`relation_b\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`relation_b_created_at_idx\` ON \`relation_b\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`pg_migrations_my_array_my_sub_array\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`pg_migrations_my_array\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_array_my_sub_array_order_idx\` ON \`pg_migrations_my_array_my_sub_array\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_array_my_sub_array_parent_id_idx\` ON \`pg_migrations_my_array_my_sub_array\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`pg_migrations_my_array_my_sub_array_locales\` (
    \`relation3_id\` integer,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` text NOT NULL,
    FOREIGN KEY (\`relation3_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`pg_migrations_my_array_my_sub_array\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_array_my_sub_array_relation3_idx\` ON \`pg_migrations_my_array_my_sub_array_locales\` (\`relation3_id\`,\`_locale\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`pg_migrations_my_array_my_sub_array_locales_locale_parent_id\` ON \`pg_migrations_my_array_my_sub_array_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_array_my_sub_array_locales_parent_id_idx\` ON \`pg_migrations_my_array_my_sub_array_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`pg_migrations_my_array\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`relation2_id\` integer,
    FOREIGN KEY (\`relation2_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`pg_migrations\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_array_order_idx\` ON \`pg_migrations_my_array\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_array_parent_id_idx\` ON \`pg_migrations_my_array\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_array_relation2_idx\` ON \`pg_migrations_my_array\` (\`relation2_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`pg_migrations_blocks_my_block\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`relation5_id\` integer,
    \`block_name\` text,
    FOREIGN KEY (\`relation5_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`pg_migrations\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`pg_migrations_blocks_my_block_order_idx\` ON \`pg_migrations_blocks_my_block\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_blocks_my_block_parent_id_idx\` ON \`pg_migrations_blocks_my_block\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_blocks_my_block_path_idx\` ON \`pg_migrations_blocks_my_block\` (\`_path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_blocks_my_block_relation5_idx\` ON \`pg_migrations_blocks_my_block\` (\`relation5_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`pg_migrations_blocks_my_block_locales\` (
    \`relation6_id\` integer,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` text NOT NULL,
    FOREIGN KEY (\`relation6_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`pg_migrations_blocks_my_block\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`pg_migrations_blocks_my_block_relation6_idx\` ON \`pg_migrations_blocks_my_block_locales\` (\`relation6_id\`,\`_locale\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`pg_migrations_blocks_my_block_locales_locale_parent_id_uniqu\` ON \`pg_migrations_blocks_my_block_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_blocks_my_block_locales_parent_id_idx\` ON \`pg_migrations_blocks_my_block_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`pg_migrations\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`relation1_id\` integer,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`relation1_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`pg_migrations_relation1_idx\` ON \`pg_migrations\` (\`relation1_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_updated_at_idx\` ON \`pg_migrations\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_created_at_idx\` ON \`pg_migrations\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`pg_migrations_locales\` (
    \`my_group_relation4_id\` integer,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`my_group_relation4_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`pg_migrations\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`pg_migrations_my_group_my_group_relation4_idx\` ON \`pg_migrations_locales\` (\`my_group_relation4_id\`,\`_locale\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`pg_migrations_locales_locale_parent_id_unique\` ON \`pg_migrations_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`pg_migrations_locales_parent_id_idx\` ON \`pg_migrations_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_pg_migrations_v_version_my_array_my_sub_array\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_pg_migrations_v_version_my_array\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_array_my_sub_array_order_idx\` ON \`_pg_migrations_v_version_my_array_my_sub_array\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_array_my_sub_array_parent_id_idx\` ON \`_pg_migrations_v_version_my_array_my_sub_array\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_pg_migrations_v_version_my_array_my_sub_array_locales\` (
    \`relation3_id\` integer,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`relation3_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_pg_migrations_v_version_my_array_my_sub_array\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_array_my_sub_array_relation3_idx\` ON \`_pg_migrations_v_version_my_array_my_sub_array_locales\` (\`relation3_id\`,\`_locale\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`_pg_migrations_v_version_my_array_my_sub_array_locales_local\` ON \`_pg_migrations_v_version_my_array_my_sub_array_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_array_my_sub_array_locales_p_idx\` ON \`_pg_migrations_v_version_my_array_my_sub_array_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_pg_migrations_v_version_my_array\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`relation2_id\` integer,
    \`_uuid\` text,
    FOREIGN KEY (\`relation2_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_pg_migrations_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_array_order_idx\` ON \`_pg_migrations_v_version_my_array\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_array_parent_id_idx\` ON \`_pg_migrations_v_version_my_array\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_array_relation2_idx\` ON \`_pg_migrations_v_version_my_array\` (\`relation2_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_pg_migrations_v_blocks_my_block\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`relation5_id\` integer,
    \`_uuid\` text,
    \`block_name\` text,
    FOREIGN KEY (\`relation5_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_pg_migrations_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_blocks_my_block_order_idx\` ON \`_pg_migrations_v_blocks_my_block\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_blocks_my_block_parent_id_idx\` ON \`_pg_migrations_v_blocks_my_block\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_blocks_my_block_path_idx\` ON \`_pg_migrations_v_blocks_my_block\` (\`_path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_blocks_my_block_relation5_idx\` ON \`_pg_migrations_v_blocks_my_block\` (\`relation5_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_pg_migrations_v_blocks_my_block_locales\` (
    \`relation6_id\` integer,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`relation6_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_pg_migrations_v_blocks_my_block\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_blocks_my_block_relation6_idx\` ON \`_pg_migrations_v_blocks_my_block_locales\` (\`relation6_id\`,\`_locale\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`_pg_migrations_v_blocks_my_block_locales_locale_parent_id_un\` ON \`_pg_migrations_v_blocks_my_block_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_blocks_my_block_locales_parent_id_idx\` ON \`_pg_migrations_v_blocks_my_block_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_pg_migrations_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_relation1_id\` integer,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`pg_migrations\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`version_relation1_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_parent_idx\` ON \`_pg_migrations_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_version_relation1_idx\` ON \`_pg_migrations_v\` (\`version_relation1_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_version_updated_at_idx\` ON \`_pg_migrations_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_version_created_at_idx\` ON \`_pg_migrations_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_created_at_idx\` ON \`_pg_migrations_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_updated_at_idx\` ON \`_pg_migrations_v\` (\`updated_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`_pg_migrations_v_locales\` (
    \`version_my_group_relation4_id\` integer,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`version_my_group_relation4_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_pg_migrations_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_version_my_group_version_my_group_relat_idx\` ON \`_pg_migrations_v_locales\` (\`version_my_group_relation4_id\`,\`_locale\`);`,
  )
  await db.run(
    sql`CREATE UNIQUE INDEX \`_pg_migrations_v_locales_locale_parent_id_unique\` ON \`_pg_migrations_v_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_pg_migrations_v_locales_parent_id_idx\` ON \`_pg_migrations_v_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`customs_customSelect\` (
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`value\` text,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`customs\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`customs_customSelect_order_idx\` ON \`customs_customSelect\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`customs_customSelect_parent_idx\` ON \`customs_customSelect\` (\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`customArrays\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`customs\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`customArrays_order_idx\` ON \`customArrays\` (\`_order\`);`)
  await db.run(
    sql`CREATE INDEX \`customArrays_parent_id_idx\` ON \`customArrays\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`customArrays_locales\` (
    \`localized_text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` text NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`customArrays\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`customArrays_locales_locale_parent_id_unique\` ON \`customArrays_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`customArrays_locales_parent_id_idx\` ON \`customArrays_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`customBlocks\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`customs\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`customBlocks_order_idx\` ON \`customBlocks\` (\`_order\`);`)
  await db.run(
    sql`CREATE INDEX \`customBlocks_parent_id_idx\` ON \`customBlocks\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE INDEX \`customBlocks_path_idx\` ON \`customBlocks\` (\`_path\`);`)
  await db.run(sql`CREATE TABLE \`customBlocks_locales\` (
    \`localized_text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` text NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`customBlocks\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`customBlocks_locales_locale_parent_id_unique\` ON \`customBlocks_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`customBlocks_locales_parent_id_idx\` ON \`customBlocks_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`customs\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text\` text,
    \`radio\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft'
  );
  `)
  await db.run(sql`CREATE INDEX \`customs_updated_at_idx\` ON \`customs\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`customs_created_at_idx\` ON \`customs\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`customs__status_idx\` ON \`customs\` (\`_status\`);`)
  await db.run(sql`CREATE TABLE \`customs_locales\` (
    \`localized_text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`customs\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`customs_locales_locale_parent_id_unique\` ON \`customs_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`customs_locales_parent_id_idx\` ON \`customs_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`customs_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`relation_a_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`customs\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`relation_a_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`customs_rels_order_idx\` ON \`customs_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`customs_rels_parent_idx\` ON \`customs_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`customs_rels_path_idx\` ON \`customs_rels\` (\`path\`);`)
  await db.run(
    sql`CREATE INDEX \`customs_rels_relation_a_id_idx\` ON \`customs_rels\` (\`relation_a_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`__customs_v_version_customSelect_v\` (
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`value\` text,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`_customs_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`__customs_v_version_customSelect_v_order_idx\` ON \`__customs_v_version_customSelect_v\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`__customs_v_version_customSelect_v_parent_idx\` ON \`__customs_v_version_customSelect_v\` (\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_customArrays_v\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_customs_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_customArrays_v_order_idx\` ON \`_customArrays_v\` (\`_order\`);`)
  await db.run(
    sql`CREATE INDEX \`_customArrays_v_parent_id_idx\` ON \`_customArrays_v\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_customArrays_v_locales\` (
    \`localized_text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_customArrays_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`_customArrays_v_locales_locale_parent_id_unique\` ON \`_customArrays_v_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_customArrays_v_locales_parent_id_idx\` ON \`_customArrays_v_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_customBlocks_v\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text\` text,
    \`_uuid\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_customs_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_customBlocks_v_order_idx\` ON \`_customBlocks_v\` (\`_order\`);`)
  await db.run(
    sql`CREATE INDEX \`_customBlocks_v_parent_id_idx\` ON \`_customBlocks_v\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE INDEX \`_customBlocks_v_path_idx\` ON \`_customBlocks_v\` (\`_path\`);`)
  await db.run(sql`CREATE TABLE \`_customBlocks_v_locales\` (
    \`localized_text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_customBlocks_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`_customBlocks_v_locales_locale_parent_id_unique\` ON \`_customBlocks_v_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_customBlocks_v_locales_parent_id_idx\` ON \`_customBlocks_v_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_customs_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_text\` text,
    \`version_radio\` text,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`customs\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_customs_v_parent_idx\` ON \`_customs_v\` (\`parent_id\`);`)
  await db.run(
    sql`CREATE INDEX \`_customs_v_version_version_updated_at_idx\` ON \`_customs_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_customs_v_version_version_created_at_idx\` ON \`_customs_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_customs_v_version_version__status_idx\` ON \`_customs_v\` (\`version__status\`);`,
  )
  await db.run(sql`CREATE INDEX \`_customs_v_created_at_idx\` ON \`_customs_v\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`_customs_v_updated_at_idx\` ON \`_customs_v\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_customs_v_snapshot_idx\` ON \`_customs_v\` (\`snapshot\`);`)
  await db.run(
    sql`CREATE INDEX \`_customs_v_published_locale_idx\` ON \`_customs_v\` (\`published_locale\`);`,
  )
  await db.run(sql`CREATE INDEX \`_customs_v_latest_idx\` ON \`_customs_v\` (\`latest\`);`)
  await db.run(sql`CREATE TABLE \`_customs_v_locales\` (
    \`version_localized_text\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_customs_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`_customs_v_locales_locale_parent_id_unique\` ON \`_customs_v_locales\` (\`_locale\`,\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_customs_v_locales_parent_id_idx\` ON \`_customs_v_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_customs_v_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`relation_a_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`_customs_v\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`relation_a_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_customs_v_rels_order_idx\` ON \`_customs_v_rels\` (\`order\`);`)
  await db.run(
    sql`CREATE INDEX \`_customs_v_rels_parent_idx\` ON \`_customs_v_rels\` (\`parent_id\`);`,
  )
  await db.run(sql`CREATE INDEX \`_customs_v_rels_path_idx\` ON \`_customs_v_rels\` (\`path\`);`)
  await db.run(
    sql`CREATE INDEX \`_customs_v_rels_relation_a_id_idx\` ON \`_customs_v_rels\` (\`relation_a_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`places\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`country\` text,
    \`city\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`places_updated_at_idx\` ON \`places\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`places_created_at_idx\` ON \`places\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`virtual_relations\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`post_id\` integer,
    \`custom_i_d_id\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft',
    FOREIGN KEY (\`post_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`custom_i_d_id\`) REFERENCES \`custom_ids\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`virtual_relations_post_idx\` ON \`virtual_relations\` (\`post_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_relations_custom_i_d_idx\` ON \`virtual_relations\` (\`custom_i_d_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_relations_updated_at_idx\` ON \`virtual_relations\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_relations_created_at_idx\` ON \`virtual_relations\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_relations__status_idx\` ON \`virtual_relations\` (\`_status\`);`,
  )
  await db.run(sql`CREATE TABLE \`virtual_relations_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`posts_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`virtual_relations\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`posts_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`virtual_relations_rels_order_idx\` ON \`virtual_relations_rels\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_relations_rels_parent_idx\` ON \`virtual_relations_rels\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_relations_rels_path_idx\` ON \`virtual_relations_rels\` (\`path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_relations_rels_posts_id_idx\` ON \`virtual_relations_rels\` (\`posts_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_virtual_relations_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_post_id\` integer,
    \`version_custom_i_d_id\` text,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`virtual_relations\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`version_post_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`version_custom_i_d_id\`) REFERENCES \`custom_ids\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_parent_idx\` ON \`_virtual_relations_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_version_version_post_idx\` ON \`_virtual_relations_v\` (\`version_post_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_version_version_custom_i_d_idx\` ON \`_virtual_relations_v\` (\`version_custom_i_d_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_version_version_updated_at_idx\` ON \`_virtual_relations_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_version_version_created_at_idx\` ON \`_virtual_relations_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_version_version__status_idx\` ON \`_virtual_relations_v\` (\`version__status\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_created_at_idx\` ON \`_virtual_relations_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_updated_at_idx\` ON \`_virtual_relations_v\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_snapshot_idx\` ON \`_virtual_relations_v\` (\`snapshot\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_published_locale_idx\` ON \`_virtual_relations_v\` (\`published_locale\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_latest_idx\` ON \`_virtual_relations_v\` (\`latest\`);`,
  )
  await db.run(sql`CREATE TABLE \`_virtual_relations_v_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`posts_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`_virtual_relations_v\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`posts_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_rels_order_idx\` ON \`_virtual_relations_v_rels\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_rels_parent_idx\` ON \`_virtual_relations_v_rels\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_rels_path_idx\` ON \`_virtual_relations_v_rels\` (\`path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_virtual_relations_v_rels_posts_id_idx\` ON \`_virtual_relations_v_rels\` (\`posts_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`fields_persistance_blocks_block_with_virtual\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`fields_persistance\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`fields_persistance_blocks_block_with_virtual_order_idx\` ON \`fields_persistance_blocks_block_with_virtual\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`fields_persistance_blocks_block_with_virtual_parent_id_idx\` ON \`fields_persistance_blocks_block_with_virtual\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`fields_persistance_blocks_block_with_virtual_path_idx\` ON \`fields_persistance_blocks_block_with_virtual\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`fields_persistance\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`fields_persistance_updated_at_idx\` ON \`fields_persistance\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`fields_persistance_created_at_idx\` ON \`fields_persistance\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`custom_ids\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`title\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft'
  );
  `)
  await db.run(sql`CREATE INDEX \`custom_ids_updated_at_idx\` ON \`custom_ids\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`custom_ids_created_at_idx\` ON \`custom_ids\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`custom_ids__status_idx\` ON \`custom_ids\` (\`_status\`);`)
  await db.run(sql`CREATE TABLE \`_custom_ids_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` text,
    \`version_title\` text,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`custom_ids\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_custom_ids_v_parent_idx\` ON \`_custom_ids_v\` (\`parent_id\`);`)
  await db.run(
    sql`CREATE INDEX \`_custom_ids_v_version_version_updated_at_idx\` ON \`_custom_ids_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_custom_ids_v_version_version_created_at_idx\` ON \`_custom_ids_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_custom_ids_v_version_version__status_idx\` ON \`_custom_ids_v\` (\`version__status\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_custom_ids_v_created_at_idx\` ON \`_custom_ids_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_custom_ids_v_updated_at_idx\` ON \`_custom_ids_v\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_custom_ids_v_snapshot_idx\` ON \`_custom_ids_v\` (\`snapshot\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_custom_ids_v_published_locale_idx\` ON \`_custom_ids_v\` (\`published_locale\`);`,
  )
  await db.run(sql`CREATE INDEX \`_custom_ids_v_latest_idx\` ON \`_custom_ids_v\` (\`latest\`);`)
  await db.run(sql`CREATE TABLE \`fake_custom_ids\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`title\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`fake_custom_ids_updated_at_idx\` ON \`fake_custom_ids\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`fake_custom_ids_created_at_idx\` ON \`fake_custom_ids\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`relationships_migration\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`relationship_id\` integer,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`relationship_id\`) REFERENCES \`default_values\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`relationships_migration_relationship_idx\` ON \`relationships_migration\` (\`relationship_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`relationships_migration_updated_at_idx\` ON \`relationships_migration\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`relationships_migration_created_at_idx\` ON \`relationships_migration\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`relationships_migration_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`default_values_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`relationships_migration\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`default_values_id\`) REFERENCES \`default_values\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`relationships_migration_rels_order_idx\` ON \`relationships_migration_rels\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`relationships_migration_rels_parent_idx\` ON \`relationships_migration_rels\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`relationships_migration_rels_path_idx\` ON \`relationships_migration_rels\` (\`path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`relationships_migration_rels_default_values_id_idx\` ON \`relationships_migration_rels\` (\`default_values_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_relationships_migration_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_relationship_id\` integer,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`relationships_migration\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`version_relationship_id\`) REFERENCES \`default_values\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_parent_idx\` ON \`_relationships_migration_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_version_version_relationship_idx\` ON \`_relationships_migration_v\` (\`version_relationship_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_version_version_updated_at_idx\` ON \`_relationships_migration_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_version_version_created_at_idx\` ON \`_relationships_migration_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_created_at_idx\` ON \`_relationships_migration_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_updated_at_idx\` ON \`_relationships_migration_v\` (\`updated_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`_relationships_migration_v_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`default_values_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`_relationships_migration_v\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`default_values_id\`) REFERENCES \`default_values\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_rels_order_idx\` ON \`_relationships_migration_v_rels\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_rels_parent_idx\` ON \`_relationships_migration_v_rels\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_rels_path_idx\` ON \`_relationships_migration_v_rels\` (\`path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_relationships_migration_v_rels_default_values_id_idx\` ON \`_relationships_migration_v_rels\` (\`default_values_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`compound_indexes\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`one\` text,
    \`two\` text,
    \`three\` text,
    \`group_four\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`compound_indexes_updated_at_idx\` ON \`compound_indexes\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`compound_indexes_created_at_idx\` ON \`compound_indexes\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE UNIQUE INDEX \`one_two_idx\` ON \`compound_indexes\` (\`one\`,\`two\`);`)
  await db.run(
    sql`CREATE UNIQUE INDEX \`three_group_four_idx\` ON \`compound_indexes\` (\`three\`,\`group_four\`);`,
  )
  await db.run(sql`CREATE TABLE \`short_nested_1\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`shortname\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`short_nested_1_order_idx\` ON \`short_nested_1\` (\`_order\`);`)
  await db.run(
    sql`CREATE INDEX \`short_nested_1_parent_id_idx\` ON \`short_nested_1\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`shortname\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`aliases\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`shortname_order_idx\` ON \`shortname\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`shortname_parent_id_idx\` ON \`shortname\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`aliases\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE INDEX \`aliases_updated_at_idx\` ON \`aliases\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`aliases_created_at_idx\` ON \`aliases\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`blocks_docs_blocks_cta\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`_locale\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`blocks_docs\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`blocks_docs_blocks_cta_order_idx\` ON \`blocks_docs_blocks_cta\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`blocks_docs_blocks_cta_parent_id_idx\` ON \`blocks_docs_blocks_cta\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`blocks_docs_blocks_cta_path_idx\` ON \`blocks_docs_blocks_cta\` (\`_path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`blocks_docs_blocks_cta_locale_idx\` ON \`blocks_docs_blocks_cta\` (\`_locale\`);`,
  )
  await db.run(sql`CREATE TABLE \`blocks_docs_blocks_cta_2\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`text\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`blocks_docs\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`blocks_docs_blocks_cta_2_order_idx\` ON \`blocks_docs_blocks_cta_2\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`blocks_docs_blocks_cta_2_parent_id_idx\` ON \`blocks_docs_blocks_cta_2\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`blocks_docs_blocks_cta_2_path_idx\` ON \`blocks_docs_blocks_cta_2\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`blocks_docs\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`blocks_docs_updated_at_idx\` ON \`blocks_docs\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`blocks_docs_created_at_idx\` ON \`blocks_docs\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`unique_fields\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`slug_field\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE UNIQUE INDEX \`unique_fields_slug_field_idx\` ON \`unique_fields\` (\`slug_field\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`unique_fields_updated_at_idx\` ON \`unique_fields\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`unique_fields_created_at_idx\` ON \`unique_fields\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`select_has_many_roles\` (
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`value\` text,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`select_has_many\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`select_has_many_roles_order_idx\` ON \`select_has_many_roles\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`select_has_many_roles_parent_idx\` ON \`select_has_many_roles\` (\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`select_has_many_food\` (
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`value\` text,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`select_has_many\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`select_has_many_food_order_idx\` ON \`select_has_many_food\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`select_has_many_food_parent_idx\` ON \`select_has_many_food\` (\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`select_has_many\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`select_has_many_updated_at_idx\` ON \`select_has_many\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`select_has_many_created_at_idx\` ON \`select_has_many\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_names_locales\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`value\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`reserved_field_names\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_locales_order_idx\` ON \`reserved_field_names_locales\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_locales_parent_id_idx\` ON \`reserved_field_names_locales\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_names_numbers\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`draw_position\` numeric,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`reserved_field_names\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_numbers_order_idx\` ON \`reserved_field_names_numbers\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_numbers_parent_id_idx\` ON \`reserved_field_names_numbers\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_names_texts\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`value\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`reserved_field_names\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_texts_order_idx\` ON \`reserved_field_names_texts\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_texts_parent_id_idx\` ON \`reserved_field_names_texts\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_names_rels\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`value\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`reserved_field_names\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_rels_order_idx\` ON \`reserved_field_names_rels\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_rels_parent_id_idx\` ON \`reserved_field_names_rels\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_names\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_updated_at_idx\` ON \`reserved_field_names\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_names_created_at_idx\` ON \`reserved_field_names\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_name_clashes_localized_scores\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`reserved_field_name_clashes\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_localized_scores_order_idx\` ON \`reserved_field_name_clashes_localized_scores\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_localized_scores_parent_id_idx\` ON \`reserved_field_name_clashes_localized_scores\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_name_clashes_numbers\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`number\` numeric,
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`locale\` text,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`reserved_field_name_clashes\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_numbers_order_parent_idx\` ON \`reserved_field_name_clashes_numbers\` (\`order\`,\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_numbers_locale_parent\` ON \`reserved_field_name_clashes_numbers\` (\`locale\`,\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_name_clashes_numbers_field\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`reserved_field_name_clashes\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_numbers_field_order_idx\` ON \`reserved_field_name_clashes_numbers_field\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_numbers_field_parent_id_idx\` ON \`reserved_field_name_clashes_numbers_field\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`reserved_field_name_clashes\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft'
  );
  `)
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_updated_at_idx\` ON \`reserved_field_name_clashes\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes_created_at_idx\` ON \`reserved_field_name_clashes\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`reserved_field_name_clashes__status_idx\` ON \`reserved_field_name_clashes\` (\`_status\`);`,
  )
  await db.run(sql`CREATE TABLE \`_reserved_field_name_clashes_v_version_localized_scores\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_reserved_field_name_clashes_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_localized_scores_order_idx\` ON \`_reserved_field_name_clashes_v_version_localized_scores\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_localized_scores_parent_id_idx\` ON \`_reserved_field_name_clashes_v_version_localized_scores\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_reserved_field_name_clashes_v_version_numbers\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`draw_position\` numeric,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_reserved_field_name_clashes_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_numbers_order_idx\` ON \`_reserved_field_name_clashes_v_version_numbers\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_numbers_parent_id_idx\` ON \`_reserved_field_name_clashes_v_version_numbers\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_reserved_field_name_clashes_v_version_numbers_field\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`label\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_reserved_field_name_clashes_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_numbers_field_order_idx\` ON \`_reserved_field_name_clashes_v_version_numbers_field\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_numbers_field_parent_id_idx\` ON \`_reserved_field_name_clashes_v_version_numbers_field\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_reserved_field_name_clashes_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`parent_id\` integer,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`reserved_field_name_clashes\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_parent_idx\` ON \`_reserved_field_name_clashes_v\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_version_updated_a_idx\` ON \`_reserved_field_name_clashes_v\` (\`version_updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_version_created_a_idx\` ON \`_reserved_field_name_clashes_v\` (\`version_created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_version_version__status_idx\` ON \`_reserved_field_name_clashes_v\` (\`version__status\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_created_at_idx\` ON \`_reserved_field_name_clashes_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_updated_at_idx\` ON \`_reserved_field_name_clashes_v\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_snapshot_idx\` ON \`_reserved_field_name_clashes_v\` (\`snapshot\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_published_locale_idx\` ON \`_reserved_field_name_clashes_v\` (\`published_locale\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_latest_idx\` ON \`_reserved_field_name_clashes_v\` (\`latest\`);`,
  )
  await db.run(sql`CREATE TABLE \`_reserved_field_name_clashes_v_numbers\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`number\` numeric,
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`locale\` text,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`_reserved_field_name_clashes_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_numbers_order_parent_idx\` ON \`_reserved_field_name_clashes_v_numbers\` (\`order\`,\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_reserved_field_name_clashes_v_numbers_locale_parent\` ON \`_reserved_field_name_clashes_v_numbers\` (\`locale\`,\`parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`virtual_linked_tenants\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`slug\` text NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`virtual_linked_tenants_updated_at_idx\` ON \`virtual_linked_tenants\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_linked_tenants_created_at_idx\` ON \`virtual_linked_tenants\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`virtual_linked_roles\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`project_id\` integer NOT NULL,
    \`tenant_id\` integer NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`virtual_linked_projects\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`tenant_id\`) REFERENCES \`virtual_linked_tenants\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`virtual_linked_roles_project_idx\` ON \`virtual_linked_roles\` (\`project_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_linked_roles_tenant_idx\` ON \`virtual_linked_roles\` (\`tenant_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_linked_roles_updated_at_idx\` ON \`virtual_linked_roles\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_linked_roles_created_at_idx\` ON \`virtual_linked_roles\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`virtual_linked_projects\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`virtual_linked_projects_updated_at_idx\` ON \`virtual_linked_projects\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`virtual_linked_projects_created_at_idx\` ON \`virtual_linked_projects\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`payload_kv\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`key\` text NOT NULL,
    \`data\` text NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`payload_kv_key_idx\` ON \`payload_kv\` (\`key\`);`)
  await db.run(sql`CREATE TABLE \`users_sessions\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`created_at\` text,
    \`expires_at\` text NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`users_sessions_order_idx\` ON \`users_sessions\` (\`_order\`);`)
  await db.run(
    sql`CREATE INDEX \`users_sessions_parent_id_idx\` ON \`users_sessions\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`users\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`email\` text NOT NULL,
    \`reset_password_token\` text,
    \`reset_password_expiration\` text,
    \`salt\` text,
    \`hash\` text,
    \`reset_password_requested_at\` text,
    \`login_attempts\` numeric DEFAULT 0,
    \`lock_until\` text
  );
  `)
  await db.run(sql`CREATE INDEX \`users_updated_at_idx\` ON \`users\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`users_created_at_idx\` ON \`users\` (\`created_at\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`users_email_idx\` ON \`users\` (\`email\`);`)
  await db.run(sql`CREATE TABLE \`payload_locked_documents\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`global_slug\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_global_slug_idx\` ON \`payload_locked_documents\` (\`global_slug\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_updated_at_idx\` ON \`payload_locked_documents\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_created_at_idx\` ON \`payload_locked_documents\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`payload_locked_documents_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`row_id_storage_id\` integer,
    \`versioned_row_id_storage_id\` integer,
    \`write_input_id\` integer,
    \`no_time_stamps_id\` integer,
    \`categories_id\` integer,
    \`simple_id\` integer,
    \`draft_with_array_id\` integer,
    \`simple_localized_id\` integer,
    \`categories_custom_id_id\` numeric,
    \`posts_id\` integer,
    \`error_on_unnamed_fields_id\` integer,
    \`default_values_id\` integer,
    \`relation_a_id\` integer,
    \`relation_b_id\` integer,
    \`pg_migrations_id\` integer,
    \`customs_id\` integer,
    \`places_id\` integer,
    \`virtual_relations_id\` integer,
    \`fields_persistance_id\` integer,
    \`custom_ids_id\` text,
    \`fake_custom_ids_id\` integer,
    \`relationships_migration_id\` integer,
    \`compound_indexes_id\` integer,
    \`aliases_id\` integer,
    \`blocks_docs_id\` integer,
    \`unique_fields_id\` integer,
    \`select_has_many_id\` integer,
    \`reserved_field_names_id\` integer,
    \`reserved_field_name_clashes_id\` integer,
    \`virtual_linked_tenants_id\` integer,
    \`virtual_linked_roles_id\` integer,
    \`virtual_linked_projects_id\` integer,
    \`users_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`payload_locked_documents\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`row_id_storage_id\`) REFERENCES \`row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`versioned_row_id_storage_id\`) REFERENCES \`versioned_row_id_storage\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`write_input_id\`) REFERENCES \`write_input\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`no_time_stamps_id\`) REFERENCES \`no_time_stamps\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`categories_id\`) REFERENCES \`categories\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`simple_id\`) REFERENCES \`simple\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`draft_with_array_id\`) REFERENCES \`draft_with_array\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`simple_localized_id\`) REFERENCES \`simple_localized\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`categories_custom_id_id\`) REFERENCES \`categories_custom_id\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`posts_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`error_on_unnamed_fields_id\`) REFERENCES \`error_on_unnamed_fields\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`default_values_id\`) REFERENCES \`default_values\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`relation_a_id\`) REFERENCES \`relation_a\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`relation_b_id\`) REFERENCES \`relation_b\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`pg_migrations_id\`) REFERENCES \`pg_migrations\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`customs_id\`) REFERENCES \`customs\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`places_id\`) REFERENCES \`places\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`virtual_relations_id\`) REFERENCES \`virtual_relations\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`fields_persistance_id\`) REFERENCES \`fields_persistance\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`custom_ids_id\`) REFERENCES \`custom_ids\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`fake_custom_ids_id\`) REFERENCES \`fake_custom_ids\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`relationships_migration_id\`) REFERENCES \`relationships_migration\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`compound_indexes_id\`) REFERENCES \`compound_indexes\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`aliases_id\`) REFERENCES \`aliases\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`blocks_docs_id\`) REFERENCES \`blocks_docs\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`unique_fields_id\`) REFERENCES \`unique_fields\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`select_has_many_id\`) REFERENCES \`select_has_many\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`reserved_field_names_id\`) REFERENCES \`reserved_field_names\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`reserved_field_name_clashes_id\`) REFERENCES \`reserved_field_name_clashes\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`virtual_linked_tenants_id\`) REFERENCES \`virtual_linked_tenants\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`virtual_linked_roles_id\`) REFERENCES \`virtual_linked_roles\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`virtual_linked_projects_id\`) REFERENCES \`virtual_linked_projects\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`users_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_order_idx\` ON \`payload_locked_documents_rels\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_parent_idx\` ON \`payload_locked_documents_rels\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_path_idx\` ON \`payload_locked_documents_rels\` (\`path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_row_id_storage_id_idx\` ON \`payload_locked_documents_rels\` (\`row_id_storage_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_versioned_row_id_storage_i_idx\` ON \`payload_locked_documents_rels\` (\`versioned_row_id_storage_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_write_input_id_idx\` ON \`payload_locked_documents_rels\` (\`write_input_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_no_time_stamps_id_idx\` ON \`payload_locked_documents_rels\` (\`no_time_stamps_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_categories_id_idx\` ON \`payload_locked_documents_rels\` (\`categories_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_simple_id_idx\` ON \`payload_locked_documents_rels\` (\`simple_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_draft_with_array_id_idx\` ON \`payload_locked_documents_rels\` (\`draft_with_array_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_simple_localized_id_idx\` ON \`payload_locked_documents_rels\` (\`simple_localized_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_categories_custom_id_id_idx\` ON \`payload_locked_documents_rels\` (\`categories_custom_id_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_posts_id_idx\` ON \`payload_locked_documents_rels\` (\`posts_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_error_on_unnamed_fields_id_idx\` ON \`payload_locked_documents_rels\` (\`error_on_unnamed_fields_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_default_values_id_idx\` ON \`payload_locked_documents_rels\` (\`default_values_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_relation_a_id_idx\` ON \`payload_locked_documents_rels\` (\`relation_a_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_relation_b_id_idx\` ON \`payload_locked_documents_rels\` (\`relation_b_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_pg_migrations_id_idx\` ON \`payload_locked_documents_rels\` (\`pg_migrations_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_customs_id_idx\` ON \`payload_locked_documents_rels\` (\`customs_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_places_id_idx\` ON \`payload_locked_documents_rels\` (\`places_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_virtual_relations_id_idx\` ON \`payload_locked_documents_rels\` (\`virtual_relations_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_fields_persistance_id_idx\` ON \`payload_locked_documents_rels\` (\`fields_persistance_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_custom_ids_id_idx\` ON \`payload_locked_documents_rels\` (\`custom_ids_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_fake_custom_ids_id_idx\` ON \`payload_locked_documents_rels\` (\`fake_custom_ids_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_relationships_migration_id_idx\` ON \`payload_locked_documents_rels\` (\`relationships_migration_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_compound_indexes_id_idx\` ON \`payload_locked_documents_rels\` (\`compound_indexes_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_aliases_id_idx\` ON \`payload_locked_documents_rels\` (\`aliases_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_blocks_docs_id_idx\` ON \`payload_locked_documents_rels\` (\`blocks_docs_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_unique_fields_id_idx\` ON \`payload_locked_documents_rels\` (\`unique_fields_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_select_has_many_id_idx\` ON \`payload_locked_documents_rels\` (\`select_has_many_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_reserved_field_names_id_idx\` ON \`payload_locked_documents_rels\` (\`reserved_field_names_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_reserved_field_name_clashe_idx\` ON \`payload_locked_documents_rels\` (\`reserved_field_name_clashes_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_virtual_linked_tenants_id_idx\` ON \`payload_locked_documents_rels\` (\`virtual_linked_tenants_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_virtual_linked_roles_id_idx\` ON \`payload_locked_documents_rels\` (\`virtual_linked_roles_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_virtual_linked_projects_id_idx\` ON \`payload_locked_documents_rels\` (\`virtual_linked_projects_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_locked_documents_rels_users_id_idx\` ON \`payload_locked_documents_rels\` (\`users_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`payload_preferences\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`key\` text,
    \`value\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`payload_preferences_key_idx\` ON \`payload_preferences\` (\`key\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_preferences_updated_at_idx\` ON \`payload_preferences\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_preferences_created_at_idx\` ON \`payload_preferences\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`payload_preferences_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`users_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`payload_preferences\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`users_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`payload_preferences_rels_order_idx\` ON \`payload_preferences_rels\` (\`order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_preferences_rels_parent_idx\` ON \`payload_preferences_rels\` (\`parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_preferences_rels_path_idx\` ON \`payload_preferences_rels\` (\`path\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_preferences_rels_users_id_idx\` ON \`payload_preferences_rels\` (\`users_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`payload_migrations\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`name\` text,
    \`batch\` numeric,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`payload_migrations_updated_at_idx\` ON \`payload_migrations\` (\`updated_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`payload_migrations_created_at_idx\` ON \`payload_migrations\` (\`created_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`row_id_storage_global_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`row_id_storage_global\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`row_id_storage_global_items_order_idx\` ON \`row_id_storage_global_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_global_items_parent_id_idx\` ON \`row_id_storage_global_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`row_id_storage_global_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`row_id_storage_global\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`row_id_storage_global_blocks_content_order_idx\` ON \`row_id_storage_global_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_global_blocks_content_parent_id_idx\` ON \`row_id_storage_global_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_global_blocks_content_path_idx\` ON \`row_id_storage_global_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`row_id_storage_global_numeric_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` numeric PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`row_id_storage_global\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`row_id_storage_global_numeric_items_order_idx\` ON \`row_id_storage_global_numeric_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`row_id_storage_global_numeric_items_parent_id_idx\` ON \`row_id_storage_global_numeric_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`row_id_storage_global\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text,
    \`created_at\` text
  );
  `)
  await db.run(sql`CREATE TABLE \`versioned_row_id_global_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`versioned_row_id_global\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_global_items_order_idx\` ON \`versioned_row_id_global_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_global_items_parent_id_idx\` ON \`versioned_row_id_global_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`versioned_row_id_global_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`versioned_row_id_global\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_global_blocks_content_order_idx\` ON \`versioned_row_id_global_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_global_blocks_content_parent_id_idx\` ON \`versioned_row_id_global_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_global_blocks_content_path_idx\` ON \`versioned_row_id_global_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`versioned_row_id_global_numeric_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` numeric PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`versioned_row_id_global\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_global_numeric_items_order_idx\` ON \`versioned_row_id_global_numeric_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`versioned_row_id_global_numeric_items_parent_id_idx\` ON \`versioned_row_id_global_numeric_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`versioned_row_id_global\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text,
    \`created_at\` text
  );
  `)
  await db.run(sql`CREATE TABLE \`_versioned_row_id_global_v_version_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`label\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_versioned_row_id_global_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_version_items_order_idx\` ON \`_versioned_row_id_global_v_version_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_version_items_parent_id_idx\` ON \`_versioned_row_id_global_v_version_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_versioned_row_id_global_v_blocks_content\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`_path\` text NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`label\` text,
    \`_uuid\` text,
    \`block_name\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_versioned_row_id_global_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_blocks_content_order_idx\` ON \`_versioned_row_id_global_v_blocks_content\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_blocks_content_parent_id_idx\` ON \`_versioned_row_id_global_v_blocks_content\` (\`_parent_id\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_blocks_content_path_idx\` ON \`_versioned_row_id_global_v_blocks_content\` (\`_path\`);`,
  )
  await db.run(sql`CREATE TABLE \`_versioned_row_id_global_v_version_numeric_items\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`_uuid\` numeric,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_versioned_row_id_global_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_version_numeric_items_order_idx\` ON \`_versioned_row_id_global_v_version_numeric_items\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_version_numeric_items_parent_id_idx\` ON \`_versioned_row_id_global_v_version_numeric_items\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`_versioned_row_id_global_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_created_at_idx\` ON \`_versioned_row_id_global_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_versioned_row_id_global_v_updated_at_idx\` ON \`_versioned_row_id_global_v\` (\`updated_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`header_items_lvl4\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`header_items_lvl3\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`header_items_lvl4_order_idx\` ON \`header_items_lvl4\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`header_items_lvl4_parent_id_idx\` ON \`header_items_lvl4\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`header_items_lvl3\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`header_items_lvl2\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`header_items_lvl3_order_idx\` ON \`header_items_lvl3\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`header_items_lvl3_parent_id_idx\` ON \`header_items_lvl3\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`header_items_lvl2\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` text NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`header_items_lvl1\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`header_items_lvl2_order_idx\` ON \`header_items_lvl2\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`header_items_lvl2_parent_id_idx\` ON \`header_items_lvl2\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`header_items_lvl1\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`label\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`header\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(
    sql`CREATE INDEX \`header_items_lvl1_order_idx\` ON \`header_items_lvl1\` (\`_order\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`header_items_lvl1_parent_id_idx\` ON \`header_items_lvl1\` (\`_parent_id\`);`,
  )
  await db.run(sql`CREATE TABLE \`header\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`updated_at\` text,
    \`created_at\` text
  );
  `)
  await db.run(sql`CREATE TABLE \`customGlobal\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text\` text,
    \`updated_at\` text,
    \`created_at\` text
  );
  `)
  await db.run(sql`CREATE TABLE \`_customGlobal_v\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`version_text\` text,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(
    sql`CREATE INDEX \`_customGlobal_v_created_at_idx\` ON \`_customGlobal_v\` (\`created_at\`);`,
  )
  await db.run(
    sql`CREATE INDEX \`_customGlobal_v_updated_at_idx\` ON \`_customGlobal_v\` (\`updated_at\`);`,
  )
  await db.run(sql`CREATE TABLE \`global_2\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text\` text,
    \`updated_at\` text,
    \`created_at\` text
  );
  `)
  await db.run(sql`CREATE TABLE \`global_3\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`text\` text,
    \`updated_at\` text,
    \`created_at\` text
  );
  `)
  await db.run(sql`CREATE TABLE \`virtual_relation_global\` (
    \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    \`post_id\` integer,
    \`updated_at\` text,
    \`created_at\` text,
    FOREIGN KEY (\`post_id\`) REFERENCES \`posts\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(
    sql`CREATE INDEX \`virtual_relation_global_post_idx\` ON \`virtual_relation_global\` (\`post_id\`);`,
  )
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`row_id_storage_items\`;`)
  await db.run(sql`DROP TABLE \`row_id_storage_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`row_id_storage_numeric_items\`;`)
  await db.run(sql`DROP TABLE \`row_id_storage\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_storage_items\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_storage_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_storage_numeric_items\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_storage\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_storage_v_version_items\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_storage_v_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_storage_v_version_numeric_items\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_storage_v\`;`)
  await db.run(sql`DROP TABLE \`write_input_blocks_content_items\`;`)
  await db.run(sql`DROP TABLE \`write_input_blocks_content_items_locales\`;`)
  await db.run(sql`DROP TABLE \`write_input_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`write_input\`;`)
  await db.run(sql`DROP TABLE \`_write_input_v_blocks_content_items\`;`)
  await db.run(sql`DROP TABLE \`_write_input_v_blocks_content_items_locales\`;`)
  await db.run(sql`DROP TABLE \`_write_input_v_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`_write_input_v\`;`)
  await db.run(sql`DROP TABLE \`no_time_stamps\`;`)
  await db.run(sql`DROP TABLE \`categories\`;`)
  await db.run(sql`DROP TABLE \`_categories_v\`;`)
  await db.run(sql`DROP TABLE \`simple\`;`)
  await db.run(sql`DROP TABLE \`draft_with_array_items\`;`)
  await db.run(sql`DROP TABLE \`draft_with_array_items_with_defaults\`;`)
  await db.run(sql`DROP TABLE \`draft_with_array\`;`)
  await db.run(sql`DROP TABLE \`_draft_with_array_v_version_items\`;`)
  await db.run(sql`DROP TABLE \`_draft_with_array_v_version_items_with_defaults\`;`)
  await db.run(sql`DROP TABLE \`_draft_with_array_v\`;`)
  await db.run(sql`DROP TABLE \`simple_localized\`;`)
  await db.run(sql`DROP TABLE \`simple_localized_locales\`;`)
  await db.run(sql`DROP TABLE \`categories_custom_id\`;`)
  await db.run(sql`DROP TABLE \`_categories_custom_id_v\`;`)
  await db.run(sql`DROP TABLE \`posts_blocks_block_fourth\`;`)
  await db.run(sql`DROP TABLE \`posts_blocks_block_third\`;`)
  await db.run(sql`DROP TABLE \`posts_array_with_i_ds\`;`)
  await db.run(sql`DROP TABLE \`posts_array_with_i_ds_locales\`;`)
  await db.run(sql`DROP TABLE \`posts_array_with_i_ds_localized\`;`)
  await db.run(sql`DROP TABLE \`posts_blocks_block_first\`;`)
  await db.run(sql`DROP TABLE \`posts\`;`)
  await db.run(sql`DROP TABLE \`posts_locales\`;`)
  await db.run(sql`DROP TABLE \`posts_numbers\`;`)
  await db.run(sql`DROP TABLE \`posts_rels\`;`)
  await db.run(sql`DROP TABLE \`error_on_unnamed_fields\`;`)
  await db.run(sql`DROP TABLE \`default_values_array\`;`)
  await db.run(sql`DROP TABLE \`default_values\`;`)
  await db.run(sql`DROP TABLE \`relation_a\`;`)
  await db.run(sql`DROP TABLE \`relation_b\`;`)
  await db.run(sql`DROP TABLE \`pg_migrations_my_array_my_sub_array\`;`)
  await db.run(sql`DROP TABLE \`pg_migrations_my_array_my_sub_array_locales\`;`)
  await db.run(sql`DROP TABLE \`pg_migrations_my_array\`;`)
  await db.run(sql`DROP TABLE \`pg_migrations_blocks_my_block\`;`)
  await db.run(sql`DROP TABLE \`pg_migrations_blocks_my_block_locales\`;`)
  await db.run(sql`DROP TABLE \`pg_migrations\`;`)
  await db.run(sql`DROP TABLE \`pg_migrations_locales\`;`)
  await db.run(sql`DROP TABLE \`_pg_migrations_v_version_my_array_my_sub_array\`;`)
  await db.run(sql`DROP TABLE \`_pg_migrations_v_version_my_array_my_sub_array_locales\`;`)
  await db.run(sql`DROP TABLE \`_pg_migrations_v_version_my_array\`;`)
  await db.run(sql`DROP TABLE \`_pg_migrations_v_blocks_my_block\`;`)
  await db.run(sql`DROP TABLE \`_pg_migrations_v_blocks_my_block_locales\`;`)
  await db.run(sql`DROP TABLE \`_pg_migrations_v\`;`)
  await db.run(sql`DROP TABLE \`_pg_migrations_v_locales\`;`)
  await db.run(sql`DROP TABLE \`customs_customSelect\`;`)
  await db.run(sql`DROP TABLE \`customArrays\`;`)
  await db.run(sql`DROP TABLE \`customArrays_locales\`;`)
  await db.run(sql`DROP TABLE \`customBlocks\`;`)
  await db.run(sql`DROP TABLE \`customBlocks_locales\`;`)
  await db.run(sql`DROP TABLE \`customs\`;`)
  await db.run(sql`DROP TABLE \`customs_locales\`;`)
  await db.run(sql`DROP TABLE \`customs_rels\`;`)
  await db.run(sql`DROP TABLE \`__customs_v_version_customSelect_v\`;`)
  await db.run(sql`DROP TABLE \`_customArrays_v\`;`)
  await db.run(sql`DROP TABLE \`_customArrays_v_locales\`;`)
  await db.run(sql`DROP TABLE \`_customBlocks_v\`;`)
  await db.run(sql`DROP TABLE \`_customBlocks_v_locales\`;`)
  await db.run(sql`DROP TABLE \`_customs_v\`;`)
  await db.run(sql`DROP TABLE \`_customs_v_locales\`;`)
  await db.run(sql`DROP TABLE \`_customs_v_rels\`;`)
  await db.run(sql`DROP TABLE \`places\`;`)
  await db.run(sql`DROP TABLE \`virtual_relations\`;`)
  await db.run(sql`DROP TABLE \`virtual_relations_rels\`;`)
  await db.run(sql`DROP TABLE \`_virtual_relations_v\`;`)
  await db.run(sql`DROP TABLE \`_virtual_relations_v_rels\`;`)
  await db.run(sql`DROP TABLE \`fields_persistance_blocks_block_with_virtual\`;`)
  await db.run(sql`DROP TABLE \`fields_persistance\`;`)
  await db.run(sql`DROP TABLE \`custom_ids\`;`)
  await db.run(sql`DROP TABLE \`_custom_ids_v\`;`)
  await db.run(sql`DROP TABLE \`fake_custom_ids\`;`)
  await db.run(sql`DROP TABLE \`relationships_migration\`;`)
  await db.run(sql`DROP TABLE \`relationships_migration_rels\`;`)
  await db.run(sql`DROP TABLE \`_relationships_migration_v\`;`)
  await db.run(sql`DROP TABLE \`_relationships_migration_v_rels\`;`)
  await db.run(sql`DROP TABLE \`compound_indexes\`;`)
  await db.run(sql`DROP TABLE \`short_nested_1\`;`)
  await db.run(sql`DROP TABLE \`shortname\`;`)
  await db.run(sql`DROP TABLE \`aliases\`;`)
  await db.run(sql`DROP TABLE \`blocks_docs_blocks_cta\`;`)
  await db.run(sql`DROP TABLE \`blocks_docs_blocks_cta_2\`;`)
  await db.run(sql`DROP TABLE \`blocks_docs\`;`)
  await db.run(sql`DROP TABLE \`unique_fields\`;`)
  await db.run(sql`DROP TABLE \`select_has_many_roles\`;`)
  await db.run(sql`DROP TABLE \`select_has_many_food\`;`)
  await db.run(sql`DROP TABLE \`select_has_many\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_names_locales\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_names_numbers\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_names_texts\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_names_rels\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_names\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_name_clashes_localized_scores\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_name_clashes_numbers\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_name_clashes_numbers_field\`;`)
  await db.run(sql`DROP TABLE \`reserved_field_name_clashes\`;`)
  await db.run(sql`DROP TABLE \`_reserved_field_name_clashes_v_version_localized_scores\`;`)
  await db.run(sql`DROP TABLE \`_reserved_field_name_clashes_v_version_numbers\`;`)
  await db.run(sql`DROP TABLE \`_reserved_field_name_clashes_v_version_numbers_field\`;`)
  await db.run(sql`DROP TABLE \`_reserved_field_name_clashes_v\`;`)
  await db.run(sql`DROP TABLE \`_reserved_field_name_clashes_v_numbers\`;`)
  await db.run(sql`DROP TABLE \`virtual_linked_tenants\`;`)
  await db.run(sql`DROP TABLE \`virtual_linked_roles\`;`)
  await db.run(sql`DROP TABLE \`virtual_linked_projects\`;`)
  await db.run(sql`DROP TABLE \`payload_kv\`;`)
  await db.run(sql`DROP TABLE \`users_sessions\`;`)
  await db.run(sql`DROP TABLE \`users\`;`)
  await db.run(sql`DROP TABLE \`payload_locked_documents\`;`)
  await db.run(sql`DROP TABLE \`payload_locked_documents_rels\`;`)
  await db.run(sql`DROP TABLE \`payload_preferences\`;`)
  await db.run(sql`DROP TABLE \`payload_preferences_rels\`;`)
  await db.run(sql`DROP TABLE \`payload_migrations\`;`)
  await db.run(sql`DROP TABLE \`row_id_storage_global_items\`;`)
  await db.run(sql`DROP TABLE \`row_id_storage_global_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`row_id_storage_global_numeric_items\`;`)
  await db.run(sql`DROP TABLE \`row_id_storage_global\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_global_items\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_global_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_global_numeric_items\`;`)
  await db.run(sql`DROP TABLE \`versioned_row_id_global\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_global_v_version_items\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_global_v_blocks_content\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_global_v_version_numeric_items\`;`)
  await db.run(sql`DROP TABLE \`_versioned_row_id_global_v\`;`)
  await db.run(sql`DROP TABLE \`header_items_lvl4\`;`)
  await db.run(sql`DROP TABLE \`header_items_lvl3\`;`)
  await db.run(sql`DROP TABLE \`header_items_lvl2\`;`)
  await db.run(sql`DROP TABLE \`header_items_lvl1\`;`)
  await db.run(sql`DROP TABLE \`header\`;`)
  await db.run(sql`DROP TABLE \`customGlobal\`;`)
  await db.run(sql`DROP TABLE \`_customGlobal_v\`;`)
  await db.run(sql`DROP TABLE \`global_2\`;`)
  await db.run(sql`DROP TABLE \`global_3\`;`)
  await db.run(sql`DROP TABLE \`virtual_relation_global\`;`)
}
