import type { MigrateUpArgs, MigrateDownArgs} from '@payloadcms/db-postgres';
import { sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."_locales" AS ENUM('en', 'es', 'uk');
  CREATE TYPE "public"."enum_categories_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__categories_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__categories_v_published_locale" AS ENUM('en', 'es', 'uk');
  CREATE TYPE "public"."enum_draft_with_array_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__draft_with_array_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__draft_with_array_v_published_locale" AS ENUM('en', 'es', 'uk');
  CREATE TYPE "public"."enum_categories_custom_id_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__categories_custom_id_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__categories_custom_id_v_published_locale" AS ENUM('en', 'es', 'uk');
  CREATE TYPE "public"."enum_default_values_select" AS ENUM('option0', 'option1', 'default');
  CREATE TYPE "public"."selectEnum" AS ENUM('a', 'b', 'c');
  CREATE TYPE "public"."radioEnum" AS ENUM('a', 'b', 'c');
  CREATE TYPE "public"."enum_customs_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__customs_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__customs_v_published_locale" AS ENUM('en', 'es', 'uk');
  CREATE TYPE "public"."enum_virtual_relations_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__virtual_relations_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__virtual_relations_v_published_locale" AS ENUM('en', 'es', 'uk');
  CREATE TYPE "public"."enum_custom_ids_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__custom_ids_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__custom_ids_v_published_locale" AS ENUM('en', 'es', 'uk');
  CREATE TYPE "public"."enum_select_has_many_roles" AS ENUM('user', 'admin', 'editor');
  CREATE TYPE "public"."enum_select_has_many_food" AS ENUM('apple', 'bananabread', 'banana');
  CREATE TYPE "public"."enum_reserved_field_name_clashes_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__reserved_field_name_clashes_v_version_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__reserved_field_name_clashes_v_published_locale" AS ENUM('en', 'es', 'uk');
  CREATE TABLE "row_id_storage_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "row_id_storage_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar,
    "block_name" varchar
  );

  CREATE TABLE "row_id_storage_numeric_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" numeric PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "row_id_storage" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "versioned_row_id_storage_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "versioned_row_id_storage_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar,
    "block_name" varchar
  );

  CREATE TABLE "versioned_row_id_storage_numeric_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" numeric PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "versioned_row_id_storage" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "_versioned_row_id_storage_v_version_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "label" varchar,
    "_uuid" varchar
  );

  CREATE TABLE "_versioned_row_id_storage_v_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "label" varchar,
    "_uuid" varchar,
    "block_name" varchar
  );

  CREATE TABLE "_versioned_row_id_storage_v_version_numeric_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "_uuid" numeric,
    "label" varchar
  );

  CREATE TABLE "_versioned_row_id_storage_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "write_input_blocks_content_items" (
    "_order" integer NOT NULL,
    "_parent_id" varchar NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "settings_label" varchar
  );

  CREATE TABLE "write_input_blocks_content_items_locales" (
    "translations_label" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" varchar NOT NULL
  );

  CREATE TABLE "write_input_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "block_name" varchar
  );

  CREATE TABLE "write_input" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "_write_input_v_blocks_content_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "settings_label" varchar,
    "_uuid" varchar
  );

  CREATE TABLE "_write_input_v_blocks_content_items_locales" (
    "translations_label" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "_write_input_v_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "_uuid" varchar,
    "block_name" varchar
  );

  CREATE TABLE "_write_input_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_title" varchar,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "no_time_stamps" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar
  );

  CREATE TABLE "categories" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar,
    "simple_id" uuid,
    "hideout_camera1_time1_image_id" uuid,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "_status" "enum_categories_status" DEFAULT 'draft'
  );

  CREATE TABLE "_categories_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_title" varchar,
    "version_simple_id" uuid,
    "version_hideout_camera1_time1_image_id" uuid,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version__status" "enum__categories_v_version_status" DEFAULT 'draft',
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "snapshot" boolean,
    "published_locale" "enum__categories_v_published_locale",
    "latest" boolean
  );

  CREATE TABLE "simple" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text" varchar,
    "number" numeric,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "draft_with_array_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text1" varchar,
    "text2" varchar,
    "text3" varchar,
    "text4" varchar,
    "text5" varchar,
    "text6" varchar,
    "text7" varchar,
    "text8" varchar
  );

  CREATE TABLE "draft_with_array_items_with_defaults" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text1" varchar DEFAULT 'default1',
    "text2" varchar DEFAULT 'default2',
    "text3" varchar DEFAULT 'default3',
    "text4" varchar DEFAULT 'default4',
    "text5" varchar DEFAULT 'default5',
    "text6" varchar DEFAULT 'default6',
    "text7" varchar DEFAULT 'default7',
    "text8" varchar DEFAULT 'default8'
  );

  CREATE TABLE "draft_with_array" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "_status" "enum_draft_with_array_status" DEFAULT 'draft'
  );

  CREATE TABLE "_draft_with_array_v_version_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text1" varchar,
    "text2" varchar,
    "text3" varchar,
    "text4" varchar,
    "text5" varchar,
    "text6" varchar,
    "text7" varchar,
    "text8" varchar,
    "_uuid" varchar
  );

  CREATE TABLE "_draft_with_array_v_version_items_with_defaults" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text1" varchar DEFAULT 'default1',
    "text2" varchar DEFAULT 'default2',
    "text3" varchar DEFAULT 'default3',
    "text4" varchar DEFAULT 'default4',
    "text5" varchar DEFAULT 'default5',
    "text6" varchar DEFAULT 'default6',
    "text7" varchar DEFAULT 'default7',
    "text8" varchar DEFAULT 'default8',
    "_uuid" varchar
  );

  CREATE TABLE "_draft_with_array_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version__status" "enum__draft_with_array_v_version_status" DEFAULT 'draft',
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "snapshot" boolean,
    "published_locale" "enum__draft_with_array_v_published_locale",
    "latest" boolean
  );

  CREATE TABLE "simple_localized" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "number" numeric,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "simple_localized_locales" (
    "text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "categories_custom_id" (
    "id" numeric PRIMARY KEY NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "_status" "enum_categories_custom_id_status" DEFAULT 'draft'
  );

  CREATE TABLE "_categories_custom_id_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" numeric,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version__status" "enum__categories_custom_id_v_version_status" DEFAULT 'draft',
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "snapshot" boolean,
    "published_locale" "enum__categories_custom_id_v_published_locale",
    "latest" boolean
  );

  CREATE TABLE "posts_blocks_block_fourth" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "block_name" varchar
  );

  CREATE TABLE "posts_blocks_block_third" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "block_name" varchar
  );

  CREATE TABLE "posts_array_with_i_ds" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar
  );

  CREATE TABLE "posts_array_with_i_ds_locales" (
    "text_localized" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" varchar NOT NULL
  );

  CREATE TABLE "posts_array_with_i_ds_localized" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_locale" "_locales" NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar
  );

  CREATE TABLE "posts_blocks_block_first" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar,
    "block_name" varchar
  );

  CREATE TABLE "posts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar NOT NULL,
    "category_id" uuid,
    "category_custom_i_d_id" numeric,
    "text" varchar,
    "number" numeric,
    "number_default" numeric DEFAULT 1,
    "publish_date" timestamp(3) with time zone,
    "test_nested_group_nested_text1" varchar,
    "test_nested_group_nested_text2" varchar,
    "d1_d2_d3_d4" varchar,
    "has_transaction" boolean,
    "throw_after_change" boolean DEFAULT false,
    "group_text" varchar,
    "tab_text" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "posts_locales" (
    "localized" varchar,
    "test_nested_group_nested_localized_text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "posts_numbers" (
    "id" serial PRIMARY KEY NOT NULL,
    "number" numeric,
    "order" integer NOT NULL,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL
  );

  CREATE TABLE "posts_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "locale" "_locales",
    "categories_id" uuid,
    "categories_custom_id_id" numeric,
    "simple_id" uuid
  );

  CREATE TABLE "error_on_unnamed_fields" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "group_within_unnamed_tab_text" varchar NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "default_values_array" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "default_value" varchar DEFAULT 'default value from database'
  );

  CREATE TABLE "default_values" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar,
    "default_value" varchar DEFAULT 'default value from database',
    "group_default_value" varchar DEFAULT 'default value from database',
    "select" "enum_default_values_select" DEFAULT 'default',
    "point" geometry(Point) DEFAULT 'SRID=4326;POINT(10 20)',
    "escape" varchar DEFAULT 'Thanks, we''re excited for you to join us.',
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "relation_a" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar,
    "rich_text" jsonb,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "relation_b" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar,
    "relationship_id" uuid,
    "rich_text" jsonb,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "pg_migrations_my_array_my_sub_array" (
    "_order" integer NOT NULL,
    "_parent_id" varchar NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL
  );

  CREATE TABLE "pg_migrations_my_array_my_sub_array_locales" (
    "relation3_id" uuid,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" varchar NOT NULL
  );

  CREATE TABLE "pg_migrations_my_array" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "relation2_id" uuid
  );

  CREATE TABLE "pg_migrations_blocks_my_block" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "relation5_id" uuid,
    "block_name" varchar
  );

  CREATE TABLE "pg_migrations_blocks_my_block_locales" (
    "relation6_id" uuid,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" varchar NOT NULL
  );

  CREATE TABLE "pg_migrations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "relation1_id" uuid,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "pg_migrations_locales" (
    "my_group_relation4_id" uuid,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "_pg_migrations_v_version_my_array_my_sub_array" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "_uuid" varchar
  );

  CREATE TABLE "_pg_migrations_v_version_my_array_my_sub_array_locales" (
    "relation3_id" uuid,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "_pg_migrations_v_version_my_array" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "relation2_id" uuid,
    "_uuid" varchar
  );

  CREATE TABLE "_pg_migrations_v_blocks_my_block" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "relation5_id" uuid,
    "_uuid" varchar,
    "block_name" varchar
  );

  CREATE TABLE "_pg_migrations_v_blocks_my_block_locales" (
    "relation6_id" uuid,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "_pg_migrations_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_relation1_id" uuid,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "_pg_migrations_v_locales" (
    "version_my_group_relation4_id" uuid,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "customs_customSelect" (
    "order" integer NOT NULL,
    "parent_id" uuid NOT NULL,
    "value" "selectEnum",
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL
  );

  CREATE TABLE "customArrays" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar
  );

  CREATE TABLE "customArrays_locales" (
    "localized_text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" varchar NOT NULL
  );

  CREATE TABLE "customBlocks" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar,
    "block_name" varchar
  );

  CREATE TABLE "customBlocks_locales" (
    "localized_text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" varchar NOT NULL
  );

  CREATE TABLE "customs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text" varchar,
    "radio" "radioEnum",
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "_status" "enum_customs_status" DEFAULT 'draft'
  );

  CREATE TABLE "customs_locales" (
    "localized_text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "customs_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "relation_a_id" uuid
  );

  CREATE TABLE "__customs_v_version_customSelect_v" (
    "order" integer NOT NULL,
    "parent_id" uuid NOT NULL,
    "value" "selectEnum",
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL
  );

  CREATE TABLE "_customArrays_v" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text" varchar,
    "_uuid" varchar
  );

  CREATE TABLE "_customArrays_v_locales" (
    "localized_text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "_customBlocks_v" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text" varchar,
    "_uuid" varchar,
    "block_name" varchar
  );

  CREATE TABLE "_customBlocks_v_locales" (
    "localized_text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "_customs_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_text" varchar,
    "version_radio" "radioEnum",
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version__status" "enum__customs_v_version_status" DEFAULT 'draft',
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "snapshot" boolean,
    "published_locale" "enum__customs_v_published_locale",
    "latest" boolean
  );

  CREATE TABLE "_customs_v_locales" (
    "version_localized_text" varchar,
    "id" serial PRIMARY KEY NOT NULL,
    "_locale" "_locales" NOT NULL,
    "_parent_id" uuid NOT NULL
  );

  CREATE TABLE "_customs_v_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "relation_a_id" uuid
  );

  CREATE TABLE "places" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "country" varchar,
    "city" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "virtual_relations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "post_id" uuid,
    "custom_i_d_id" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "_status" "enum_virtual_relations_status" DEFAULT 'draft'
  );

  CREATE TABLE "virtual_relations_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "posts_id" uuid
  );

  CREATE TABLE "_virtual_relations_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_post_id" uuid,
    "version_custom_i_d_id" varchar,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version__status" "enum__virtual_relations_v_version_status" DEFAULT 'draft',
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "snapshot" boolean,
    "published_locale" "enum__virtual_relations_v_published_locale",
    "latest" boolean
  );

  CREATE TABLE "_virtual_relations_v_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "posts_id" uuid
  );

  CREATE TABLE "fields_persistance_blocks_block_with_virtual" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar,
    "block_name" varchar
  );

  CREATE TABLE "fields_persistance" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "custom_ids" (
    "id" varchar PRIMARY KEY NOT NULL,
    "title" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "_status" "enum_custom_ids_status" DEFAULT 'draft'
  );

  CREATE TABLE "_custom_ids_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" varchar,
    "version_title" varchar,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version__status" "enum__custom_ids_v_version_status" DEFAULT 'draft',
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "snapshot" boolean,
    "published_locale" "enum__custom_ids_v_published_locale",
    "latest" boolean
  );

  CREATE TABLE "fake_custom_ids" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "title" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "relationships_migration" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "relationship_id" uuid,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "relationships_migration_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "default_values_id" uuid
  );

  CREATE TABLE "_relationships_migration_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_relationship_id" uuid,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "_relationships_migration_v_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "default_values_id" uuid
  );

  CREATE TABLE "compound_indexes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "one" varchar,
    "two" varchar,
    "three" varchar,
    "group_four" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "short_nested_1" (
    "_order" integer NOT NULL,
    "_parent_id" varchar NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar
  );

  CREATE TABLE "shortname" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL
  );

  CREATE TABLE "aliases" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "blocks_docs_blocks_cta" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "_locale" "_locales" NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar,
    "block_name" varchar
  );

  CREATE TABLE "blocks_docs_blocks_cta_2" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "text" varchar,
    "block_name" varchar
  );

  CREATE TABLE "blocks_docs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "unique_fields" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "slug_field" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "select_has_many_roles" (
    "order" integer NOT NULL,
    "parent_id" uuid NOT NULL,
    "value" "enum_select_has_many_roles",
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL
  );

  CREATE TABLE "select_has_many_food" (
    "order" integer NOT NULL,
    "parent_id" uuid NOT NULL,
    "value" "enum_select_has_many_food",
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL
  );

  CREATE TABLE "select_has_many" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "reserved_field_names_locales" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "value" varchar
  );

  CREATE TABLE "reserved_field_names_numbers" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "draw_position" numeric
  );

  CREATE TABLE "reserved_field_names_texts" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "value" varchar
  );

  CREATE TABLE "reserved_field_names_rels" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "value" varchar
  );

  CREATE TABLE "reserved_field_names" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "reserved_field_name_clashes_localized_scores" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL
  );

  CREATE TABLE "reserved_field_name_clashes_numbers" (
    "id" serial PRIMARY KEY NOT NULL,
    "number" numeric,
    "order" integer NOT NULL,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "locale" "_locales"
  );

  CREATE TABLE "reserved_field_name_clashes_numbers_field" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "reserved_field_name_clashes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "_status" "enum_reserved_field_name_clashes_status" DEFAULT 'draft'
  );

  CREATE TABLE "_reserved_field_name_clashes_v_version_localized_scores" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "_uuid" varchar
  );

  CREATE TABLE "_reserved_field_name_clashes_v_version_numbers" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "draw_position" numeric,
    "_uuid" varchar
  );

  CREATE TABLE "_reserved_field_name_clashes_v_version_numbers_field" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "label" varchar,
    "_uuid" varchar
  );

  CREATE TABLE "_reserved_field_name_clashes_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "parent_id" uuid,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "version__status" "enum__reserved_field_name_clashes_v_version_status" DEFAULT 'draft',
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "snapshot" boolean,
    "published_locale" "enum__reserved_field_name_clashes_v_published_locale",
    "latest" boolean
  );

  CREATE TABLE "_reserved_field_name_clashes_v_numbers" (
    "id" serial PRIMARY KEY NOT NULL,
    "number" numeric,
    "order" integer NOT NULL,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "locale" "_locales"
  );

  CREATE TABLE "virtual_linked_tenants" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "slug" varchar NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "virtual_linked_roles" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "tenant_id" uuid NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "virtual_linked_projects" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "payload_kv" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "key" varchar NOT NULL,
    "data" jsonb NOT NULL
  );

  CREATE TABLE "users_sessions" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "created_at" timestamp(3) with time zone,
    "expires_at" timestamp(3) with time zone NOT NULL
  );

  CREATE TABLE "users" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "email" varchar NOT NULL,
    "reset_password_token" varchar,
    "reset_password_expiration" timestamp(3) with time zone,
    "salt" varchar,
    "hash" varchar,
    "reset_password_requested_at" timestamp(3) with time zone,
    "login_attempts" numeric DEFAULT 0,
    "lock_until" timestamp(3) with time zone
  );

  CREATE TABLE "payload_locked_documents" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "global_slug" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "payload_locked_documents_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "row_id_storage_id" uuid,
    "versioned_row_id_storage_id" uuid,
    "write_input_id" uuid,
    "no_time_stamps_id" uuid,
    "categories_id" uuid,
    "simple_id" uuid,
    "draft_with_array_id" uuid,
    "simple_localized_id" uuid,
    "categories_custom_id_id" numeric,
    "posts_id" uuid,
    "error_on_unnamed_fields_id" uuid,
    "default_values_id" uuid,
    "relation_a_id" uuid,
    "relation_b_id" uuid,
    "pg_migrations_id" uuid,
    "customs_id" uuid,
    "places_id" uuid,
    "virtual_relations_id" uuid,
    "fields_persistance_id" uuid,
    "custom_ids_id" varchar,
    "fake_custom_ids_id" uuid,
    "relationships_migration_id" uuid,
    "compound_indexes_id" uuid,
    "aliases_id" uuid,
    "blocks_docs_id" uuid,
    "unique_fields_id" uuid,
    "select_has_many_id" uuid,
    "reserved_field_names_id" uuid,
    "reserved_field_name_clashes_id" uuid,
    "virtual_linked_tenants_id" uuid,
    "virtual_linked_roles_id" uuid,
    "virtual_linked_projects_id" uuid,
    "users_id" uuid
  );

  CREATE TABLE "payload_preferences" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "key" varchar,
    "value" jsonb,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "payload_preferences_rels" (
    "id" serial PRIMARY KEY NOT NULL,
    "order" integer,
    "parent_id" uuid NOT NULL,
    "path" varchar NOT NULL,
    "users_id" uuid
  );

  CREATE TABLE "payload_migrations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" varchar,
    "batch" numeric,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "row_id_storage_global_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "row_id_storage_global_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar,
    "block_name" varchar
  );

  CREATE TABLE "row_id_storage_global_numeric_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" numeric PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "row_id_storage_global" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone
  );

  CREATE TABLE "versioned_row_id_global_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "versioned_row_id_global_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar,
    "block_name" varchar
  );

  CREATE TABLE "versioned_row_id_global_numeric_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" numeric PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "versioned_row_id_global" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone
  );

  CREATE TABLE "_versioned_row_id_global_v_version_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "label" varchar,
    "_uuid" varchar
  );

  CREATE TABLE "_versioned_row_id_global_v_blocks_content" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "_path" text NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "label" varchar,
    "_uuid" varchar,
    "block_name" varchar
  );

  CREATE TABLE "_versioned_row_id_global_v_version_numeric_items" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "_uuid" numeric,
    "label" varchar
  );

  CREATE TABLE "_versioned_row_id_global_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "header_items_lvl4" (
    "_order" integer NOT NULL,
    "_parent_id" varchar NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "header_items_lvl3" (
    "_order" integer NOT NULL,
    "_parent_id" varchar NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "header_items_lvl2" (
    "_order" integer NOT NULL,
    "_parent_id" varchar NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "header_items_lvl1" (
    "_order" integer NOT NULL,
    "_parent_id" uuid NOT NULL,
    "id" varchar PRIMARY KEY NOT NULL,
    "label" varchar
  );

  CREATE TABLE "header" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "updated_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone
  );

  CREATE TABLE "customGlobal" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text" varchar,
    "updated_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone
  );

  CREATE TABLE "_customGlobal_v" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "version_text" varchar,
    "version_updated_at" timestamp(3) with time zone,
    "version_created_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "global_2" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text" varchar,
    "updated_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone
  );

  CREATE TABLE "global_3" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "text" varchar,
    "updated_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone
  );

  CREATE TABLE "virtual_relation_global" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "post_id" uuid,
    "updated_at" timestamp(3) with time zone,
    "created_at" timestamp(3) with time zone
  );

  ALTER TABLE "row_id_storage_items" ADD CONSTRAINT "row_id_storage_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "row_id_storage_blocks_content" ADD CONSTRAINT "row_id_storage_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "row_id_storage_numeric_items" ADD CONSTRAINT "row_id_storage_numeric_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "versioned_row_id_storage_items" ADD CONSTRAINT "versioned_row_id_storage_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."versioned_row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "versioned_row_id_storage_blocks_content" ADD CONSTRAINT "versioned_row_id_storage_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."versioned_row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "versioned_row_id_storage_numeric_items" ADD CONSTRAINT "versioned_row_id_storage_numeric_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."versioned_row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_versioned_row_id_storage_v_version_items" ADD CONSTRAINT "_versioned_row_id_storage_v_version_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_versioned_row_id_storage_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_versioned_row_id_storage_v_blocks_content" ADD CONSTRAINT "_versioned_row_id_storage_v_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_versioned_row_id_storage_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_versioned_row_id_storage_v_version_numeric_items" ADD CONSTRAINT "_versioned_row_id_storage_v_version_numeric_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_versioned_row_id_storage_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_versioned_row_id_storage_v" ADD CONSTRAINT "_versioned_row_id_storage_v_parent_id_versioned_row_863d9483_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."versioned_row_id_storage"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "write_input_blocks_content_items" ADD CONSTRAINT "write_input_blocks_content_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."write_input_blocks_content"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "write_input_blocks_content_items_locales" ADD CONSTRAINT "write_input_blocks_content_items_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."write_input_blocks_content_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "write_input_blocks_content" ADD CONSTRAINT "write_input_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."write_input"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_write_input_v_blocks_content_items" ADD CONSTRAINT "_write_input_v_blocks_content_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_write_input_v_blocks_content"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_write_input_v_blocks_content_items_locales" ADD CONSTRAINT "_write_input_v_blocks_content_items_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_write_input_v_blocks_content_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_write_input_v_blocks_content" ADD CONSTRAINT "_write_input_v_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_write_input_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_write_input_v" ADD CONSTRAINT "_write_input_v_parent_id_write_input_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."write_input"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "categories" ADD CONSTRAINT "categories_simple_id_simple_id_fk" FOREIGN KEY ("simple_id") REFERENCES "public"."simple"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "categories" ADD CONSTRAINT "categories_hideout_camera1_time1_image_id_posts_id_fk" FOREIGN KEY ("hideout_camera1_time1_image_id") REFERENCES "public"."posts"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_categories_v" ADD CONSTRAINT "_categories_v_parent_id_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_categories_v" ADD CONSTRAINT "_categories_v_version_simple_id_simple_id_fk" FOREIGN KEY ("version_simple_id") REFERENCES "public"."simple"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_categories_v" ADD CONSTRAINT "_categories_v_version_hideout_camera1_time1_image_i_740e2783_fk" FOREIGN KEY ("version_hideout_camera1_time1_image_id") REFERENCES "public"."posts"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "draft_with_array_items" ADD CONSTRAINT "draft_with_array_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."draft_with_array"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "draft_with_array_items_with_defaults" ADD CONSTRAINT "draft_with_array_items_with_defaults_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."draft_with_array"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_draft_with_array_v_version_items" ADD CONSTRAINT "_draft_with_array_v_version_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_draft_with_array_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_draft_with_array_v_version_items_with_defaults" ADD CONSTRAINT "_draft_with_array_v_version_items_with_defaults_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_draft_with_array_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_draft_with_array_v" ADD CONSTRAINT "_draft_with_array_v_parent_id_draft_with_array_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."draft_with_array"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "simple_localized_locales" ADD CONSTRAINT "simple_localized_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."simple_localized"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_categories_custom_id_v" ADD CONSTRAINT "_categories_custom_id_v_parent_id_categories_custom_id_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories_custom_id"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "posts_blocks_block_fourth" ADD CONSTRAINT "posts_blocks_block_fourth_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_blocks_block_third" ADD CONSTRAINT "posts_blocks_block_third_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_array_with_i_ds" ADD CONSTRAINT "posts_array_with_i_ds_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_array_with_i_ds_locales" ADD CONSTRAINT "posts_array_with_i_ds_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts_array_with_i_ds"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_array_with_i_ds_localized" ADD CONSTRAINT "posts_array_with_i_ds_localized_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_blocks_block_first" ADD CONSTRAINT "posts_blocks_block_first_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts" ADD CONSTRAINT "posts_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "posts" ADD CONSTRAINT "posts_category_custom_i_d_id_categories_custom_id_id_fk" FOREIGN KEY ("category_custom_i_d_id") REFERENCES "public"."categories_custom_id"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "posts_locales" ADD CONSTRAINT "posts_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_numbers" ADD CONSTRAINT "posts_numbers_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_rels" ADD CONSTRAINT "posts_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_rels" ADD CONSTRAINT "posts_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_rels" ADD CONSTRAINT "posts_rels_categories_custom_id_fk" FOREIGN KEY ("categories_custom_id_id") REFERENCES "public"."categories_custom_id"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "posts_rels" ADD CONSTRAINT "posts_rels_simple_fk" FOREIGN KEY ("simple_id") REFERENCES "public"."simple"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "default_values_array" ADD CONSTRAINT "default_values_array_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."default_values"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "relation_b" ADD CONSTRAINT "relation_b_relationship_id_relation_a_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."relation_a"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pg_migrations_my_array_my_sub_array" ADD CONSTRAINT "pg_migrations_my_array_my_sub_array_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pg_migrations_my_array"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pg_migrations_my_array_my_sub_array_locales" ADD CONSTRAINT "pg_migrations_my_array_my_sub_array_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pg_migrations_my_array_my_sub_array"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pg_migrations_my_array_my_sub_array_locales" ADD CONSTRAINT "pg_migrations_my_array_my_sub_array_locales_relatio_09ef2ec7_fk" FOREIGN KEY ("relation3_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pg_migrations_my_array" ADD CONSTRAINT "pg_migrations_my_array_relation2_id_relation_b_id_fk" FOREIGN KEY ("relation2_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pg_migrations_my_array" ADD CONSTRAINT "pg_migrations_my_array_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pg_migrations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pg_migrations_blocks_my_block" ADD CONSTRAINT "pg_migrations_blocks_my_block_relation5_id_relation_a_id_fk" FOREIGN KEY ("relation5_id") REFERENCES "public"."relation_a"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pg_migrations_blocks_my_block" ADD CONSTRAINT "pg_migrations_blocks_my_block_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pg_migrations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pg_migrations_blocks_my_block_locales" ADD CONSTRAINT "pg_migrations_blocks_my_block_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pg_migrations_blocks_my_block"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "pg_migrations_blocks_my_block_locales" ADD CONSTRAINT "pg_migrations_blocks_my_block_locales_relation6_id__05540207_fk" FOREIGN KEY ("relation6_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pg_migrations" ADD CONSTRAINT "pg_migrations_relation1_id_relation_a_id_fk" FOREIGN KEY ("relation1_id") REFERENCES "public"."relation_a"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pg_migrations_locales" ADD CONSTRAINT "pg_migrations_locales_my_group_relation4_id_relation_b_id_fk" FOREIGN KEY ("my_group_relation4_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "pg_migrations_locales" ADD CONSTRAINT "pg_migrations_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pg_migrations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_version_my_array_my_sub_array" ADD CONSTRAINT "_pg_migrations_v_version_my_array_my_sub_array_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pg_migrations_v_version_my_array"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_version_my_array_my_sub_array_locales" ADD CONSTRAINT "_pg_migrations_v_version_my_array_my_sub_array_locales_pa_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pg_migrations_v_version_my_array_my_sub_array"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_version_my_array_my_sub_array_locales" ADD CONSTRAINT "_pg_migrations_v_version_my_array_my_sub_array_loca_54f6cfc8_fk" FOREIGN KEY ("relation3_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_version_my_array" ADD CONSTRAINT "_pg_migrations_v_version_my_array_relation2_id_relation_b_id_fk" FOREIGN KEY ("relation2_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_version_my_array" ADD CONSTRAINT "_pg_migrations_v_version_my_array_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pg_migrations_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_blocks_my_block" ADD CONSTRAINT "_pg_migrations_v_blocks_my_block_relation5_id_relation_a_id_fk" FOREIGN KEY ("relation5_id") REFERENCES "public"."relation_a"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_blocks_my_block" ADD CONSTRAINT "_pg_migrations_v_blocks_my_block_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pg_migrations_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_blocks_my_block_locales" ADD CONSTRAINT "_pg_migrations_v_blocks_my_block_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pg_migrations_v_blocks_my_block"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_blocks_my_block_locales" ADD CONSTRAINT "_pg_migrations_v_blocks_my_block_locales_relation6__dad28d0f_fk" FOREIGN KEY ("relation6_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v" ADD CONSTRAINT "_pg_migrations_v_parent_id_pg_migrations_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pg_migrations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v" ADD CONSTRAINT "_pg_migrations_v_version_relation1_id_relation_a_id_fk" FOREIGN KEY ("version_relation1_id") REFERENCES "public"."relation_a"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_locales" ADD CONSTRAINT "_pg_migrations_v_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_pg_migrations_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_pg_migrations_v_locales" ADD CONSTRAINT "_pg_migrations_v_locales_version_my_group_relation4_76bd5f13_fk" FOREIGN KEY ("version_my_group_relation4_id") REFERENCES "public"."relation_b"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "customs_customSelect" ADD CONSTRAINT "customs_customSelect_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."customs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "customArrays" ADD CONSTRAINT "customArrays_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."customs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "customArrays_locales" ADD CONSTRAINT "customArrays_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."customArrays"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "customBlocks" ADD CONSTRAINT "customBlocks_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."customs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "customBlocks_locales" ADD CONSTRAINT "customBlocks_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."customBlocks"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "customs_locales" ADD CONSTRAINT "customs_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."customs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "customs_rels" ADD CONSTRAINT "customs_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."customs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "customs_rels" ADD CONSTRAINT "customs_rels_relation_a_fk" FOREIGN KEY ("relation_a_id") REFERENCES "public"."relation_a"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "__customs_v_version_customSelect_v" ADD CONSTRAINT "__customs_v_version_customSelect_v_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_customs_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_customArrays_v" ADD CONSTRAINT "_customArrays_v_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_customs_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_customArrays_v_locales" ADD CONSTRAINT "_customArrays_v_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_customArrays_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_customBlocks_v" ADD CONSTRAINT "_customBlocks_v_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_customs_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_customBlocks_v_locales" ADD CONSTRAINT "_customBlocks_v_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_customBlocks_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_customs_v" ADD CONSTRAINT "_customs_v_parent_id_customs_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."customs"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_customs_v_locales" ADD CONSTRAINT "_customs_v_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_customs_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_customs_v_rels" ADD CONSTRAINT "_customs_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_customs_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_customs_v_rels" ADD CONSTRAINT "_customs_v_rels_relation_a_fk" FOREIGN KEY ("relation_a_id") REFERENCES "public"."relation_a"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "virtual_relations" ADD CONSTRAINT "virtual_relations_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "virtual_relations" ADD CONSTRAINT "virtual_relations_custom_i_d_id_custom_ids_id_fk" FOREIGN KEY ("custom_i_d_id") REFERENCES "public"."custom_ids"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "virtual_relations_rels" ADD CONSTRAINT "virtual_relations_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."virtual_relations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "virtual_relations_rels" ADD CONSTRAINT "virtual_relations_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_virtual_relations_v" ADD CONSTRAINT "_virtual_relations_v_parent_id_virtual_relations_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."virtual_relations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_virtual_relations_v" ADD CONSTRAINT "_virtual_relations_v_version_post_id_posts_id_fk" FOREIGN KEY ("version_post_id") REFERENCES "public"."posts"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_virtual_relations_v" ADD CONSTRAINT "_virtual_relations_v_version_custom_i_d_id_custom_ids_id_fk" FOREIGN KEY ("version_custom_i_d_id") REFERENCES "public"."custom_ids"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_virtual_relations_v_rels" ADD CONSTRAINT "_virtual_relations_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_virtual_relations_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_virtual_relations_v_rels" ADD CONSTRAINT "_virtual_relations_v_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "fields_persistance_blocks_block_with_virtual" ADD CONSTRAINT "fields_persistance_blocks_block_with_virtual_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."fields_persistance"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_custom_ids_v" ADD CONSTRAINT "_custom_ids_v_parent_id_custom_ids_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."custom_ids"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "relationships_migration" ADD CONSTRAINT "relationships_migration_relationship_id_default_values_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."default_values"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "relationships_migration_rels" ADD CONSTRAINT "relationships_migration_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."relationships_migration"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "relationships_migration_rels" ADD CONSTRAINT "relationships_migration_rels_default_values_fk" FOREIGN KEY ("default_values_id") REFERENCES "public"."default_values"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_relationships_migration_v" ADD CONSTRAINT "_relationships_migration_v_parent_id_relationships__5c9db1a5_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."relationships_migration"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_relationships_migration_v" ADD CONSTRAINT "_relationships_migration_v_version_relationship_id__a0e35370_fk" FOREIGN KEY ("version_relationship_id") REFERENCES "public"."default_values"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_relationships_migration_v_rels" ADD CONSTRAINT "_relationships_migration_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_relationships_migration_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_relationships_migration_v_rels" ADD CONSTRAINT "_relationships_migration_v_rels_default_values_fk" FOREIGN KEY ("default_values_id") REFERENCES "public"."default_values"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "short_nested_1" ADD CONSTRAINT "short_nested_1_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."shortname"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "shortname" ADD CONSTRAINT "shortname_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."aliases"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "blocks_docs_blocks_cta" ADD CONSTRAINT "blocks_docs_blocks_cta_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."blocks_docs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "blocks_docs_blocks_cta_2" ADD CONSTRAINT "blocks_docs_blocks_cta_2_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."blocks_docs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "select_has_many_roles" ADD CONSTRAINT "select_has_many_roles_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."select_has_many"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "select_has_many_food" ADD CONSTRAINT "select_has_many_food_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."select_has_many"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "reserved_field_names_locales" ADD CONSTRAINT "reserved_field_names_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."reserved_field_names"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "reserved_field_names_numbers" ADD CONSTRAINT "reserved_field_names_numbers_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."reserved_field_names"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "reserved_field_names_texts" ADD CONSTRAINT "reserved_field_names_texts_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."reserved_field_names"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "reserved_field_names_rels" ADD CONSTRAINT "reserved_field_names_rels_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."reserved_field_names"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "reserved_field_name_clashes_localized_scores" ADD CONSTRAINT "reserved_field_name_clashes_localized_scores_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."reserved_field_name_clashes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "reserved_field_name_clashes_numbers" ADD CONSTRAINT "reserved_field_name_clashes_numbers_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."reserved_field_name_clashes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "reserved_field_name_clashes_numbers_field" ADD CONSTRAINT "reserved_field_name_clashes_numbers_field_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."reserved_field_name_clashes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_reserved_field_name_clashes_v_version_localized_scores" ADD CONSTRAINT "_reserved_field_name_clashes_v_version_localized_sc_03fce5a2_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_reserved_field_name_clashes_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_reserved_field_name_clashes_v_version_numbers" ADD CONSTRAINT "_reserved_field_name_clashes_v_version_numbers_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_reserved_field_name_clashes_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_reserved_field_name_clashes_v_version_numbers_field" ADD CONSTRAINT "_reserved_field_name_clashes_v_version_numbers_fiel_e56b5e9a_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_reserved_field_name_clashes_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_reserved_field_name_clashes_v" ADD CONSTRAINT "_reserved_field_name_clashes_v_parent_id_reserved_f_19cf1121_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."reserved_field_name_clashes"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_reserved_field_name_clashes_v_numbers" ADD CONSTRAINT "_reserved_field_name_clashes_v_numbers_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_reserved_field_name_clashes_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "virtual_linked_roles" ADD CONSTRAINT "virtual_linked_roles_project_id_virtual_linked_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."virtual_linked_projects"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "virtual_linked_roles" ADD CONSTRAINT "virtual_linked_roles_tenant_id_virtual_linked_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."virtual_linked_tenants"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "users_sessions" ADD CONSTRAINT "users_sessions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_locked_documents"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_row_id_storage_fk" FOREIGN KEY ("row_id_storage_id") REFERENCES "public"."row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_versioned_row_id_storage_fk" FOREIGN KEY ("versioned_row_id_storage_id") REFERENCES "public"."versioned_row_id_storage"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_write_input_fk" FOREIGN KEY ("write_input_id") REFERENCES "public"."write_input"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_no_time_stamps_fk" FOREIGN KEY ("no_time_stamps_id") REFERENCES "public"."no_time_stamps"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_categories_fk" FOREIGN KEY ("categories_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_simple_fk" FOREIGN KEY ("simple_id") REFERENCES "public"."simple"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_draft_with_array_fk" FOREIGN KEY ("draft_with_array_id") REFERENCES "public"."draft_with_array"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_simple_localized_fk" FOREIGN KEY ("simple_localized_id") REFERENCES "public"."simple_localized"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_categories_custom_id_fk" FOREIGN KEY ("categories_custom_id_id") REFERENCES "public"."categories_custom_id"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_posts_fk" FOREIGN KEY ("posts_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_error_on_unnamed_fields_fk" FOREIGN KEY ("error_on_unnamed_fields_id") REFERENCES "public"."error_on_unnamed_fields"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_default_values_fk" FOREIGN KEY ("default_values_id") REFERENCES "public"."default_values"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_relation_a_fk" FOREIGN KEY ("relation_a_id") REFERENCES "public"."relation_a"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_relation_b_fk" FOREIGN KEY ("relation_b_id") REFERENCES "public"."relation_b"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_pg_migrations_fk" FOREIGN KEY ("pg_migrations_id") REFERENCES "public"."pg_migrations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_custom_schema_fk" FOREIGN KEY ("customs_id") REFERENCES "public"."customs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_places_fk" FOREIGN KEY ("places_id") REFERENCES "public"."places"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_virtual_relations_fk" FOREIGN KEY ("virtual_relations_id") REFERENCES "public"."virtual_relations"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_fields_persistance_fk" FOREIGN KEY ("fields_persistance_id") REFERENCES "public"."fields_persistance"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_custom_ids_fk" FOREIGN KEY ("custom_ids_id") REFERENCES "public"."custom_ids"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_fake_custom_ids_fk" FOREIGN KEY ("fake_custom_ids_id") REFERENCES "public"."fake_custom_ids"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_relationships_migration_fk" FOREIGN KEY ("relationships_migration_id") REFERENCES "public"."relationships_migration"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_compound_indexes_fk" FOREIGN KEY ("compound_indexes_id") REFERENCES "public"."compound_indexes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_aliases_fk" FOREIGN KEY ("aliases_id") REFERENCES "public"."aliases"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_blocks_docs_fk" FOREIGN KEY ("blocks_docs_id") REFERENCES "public"."blocks_docs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_unique_fields_fk" FOREIGN KEY ("unique_fields_id") REFERENCES "public"."unique_fields"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_select_has_many_fk" FOREIGN KEY ("select_has_many_id") REFERENCES "public"."select_has_many"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_reserved_field_names_fk" FOREIGN KEY ("reserved_field_names_id") REFERENCES "public"."reserved_field_names"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_reserved_field_name_clashes_fk" FOREIGN KEY ("reserved_field_name_clashes_id") REFERENCES "public"."reserved_field_name_clashes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_virtual_linked_tenants_fk" FOREIGN KEY ("virtual_linked_tenants_id") REFERENCES "public"."virtual_linked_tenants"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_virtual_linked_roles_fk" FOREIGN KEY ("virtual_linked_roles_id") REFERENCES "public"."virtual_linked_roles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_virtual_linked_projects_fk" FOREIGN KEY ("virtual_linked_projects_id") REFERENCES "public"."virtual_linked_projects"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."payload_preferences"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_preferences_rels" ADD CONSTRAINT "payload_preferences_rels_users_fk" FOREIGN KEY ("users_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "row_id_storage_global_items" ADD CONSTRAINT "row_id_storage_global_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."row_id_storage_global"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "row_id_storage_global_blocks_content" ADD CONSTRAINT "row_id_storage_global_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."row_id_storage_global"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "row_id_storage_global_numeric_items" ADD CONSTRAINT "row_id_storage_global_numeric_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."row_id_storage_global"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "versioned_row_id_global_items" ADD CONSTRAINT "versioned_row_id_global_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."versioned_row_id_global"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "versioned_row_id_global_blocks_content" ADD CONSTRAINT "versioned_row_id_global_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."versioned_row_id_global"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "versioned_row_id_global_numeric_items" ADD CONSTRAINT "versioned_row_id_global_numeric_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."versioned_row_id_global"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_versioned_row_id_global_v_version_items" ADD CONSTRAINT "_versioned_row_id_global_v_version_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_versioned_row_id_global_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_versioned_row_id_global_v_blocks_content" ADD CONSTRAINT "_versioned_row_id_global_v_blocks_content_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_versioned_row_id_global_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_versioned_row_id_global_v_version_numeric_items" ADD CONSTRAINT "_versioned_row_id_global_v_version_numeric_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_versioned_row_id_global_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "header_items_lvl4" ADD CONSTRAINT "header_items_lvl4_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."header_items_lvl3"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "header_items_lvl3" ADD CONSTRAINT "header_items_lvl3_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."header_items_lvl2"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "header_items_lvl2" ADD CONSTRAINT "header_items_lvl2_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."header_items_lvl1"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "header_items_lvl1" ADD CONSTRAINT "header_items_lvl1_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."header"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "virtual_relation_global" ADD CONSTRAINT "virtual_relation_global_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "row_id_storage_items_order_idx" ON "row_id_storage_items" USING btree ("_order");
  CREATE INDEX "row_id_storage_items_parent_id_idx" ON "row_id_storage_items" USING btree ("_parent_id");
  CREATE INDEX "row_id_storage_blocks_content_order_idx" ON "row_id_storage_blocks_content" USING btree ("_order");
  CREATE INDEX "row_id_storage_blocks_content_parent_id_idx" ON "row_id_storage_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "row_id_storage_blocks_content_path_idx" ON "row_id_storage_blocks_content" USING btree ("_path");
  CREATE INDEX "row_id_storage_numeric_items_order_idx" ON "row_id_storage_numeric_items" USING btree ("_order");
  CREATE INDEX "row_id_storage_numeric_items_parent_id_idx" ON "row_id_storage_numeric_items" USING btree ("_parent_id");
  CREATE INDEX "row_id_storage_updated_at_idx" ON "row_id_storage" USING btree ("updated_at");
  CREATE INDEX "row_id_storage_created_at_idx" ON "row_id_storage" USING btree ("created_at");
  CREATE INDEX "versioned_row_id_storage_items_order_idx" ON "versioned_row_id_storage_items" USING btree ("_order");
  CREATE INDEX "versioned_row_id_storage_items_parent_id_idx" ON "versioned_row_id_storage_items" USING btree ("_parent_id");
  CREATE INDEX "versioned_row_id_storage_blocks_content_order_idx" ON "versioned_row_id_storage_blocks_content" USING btree ("_order");
  CREATE INDEX "versioned_row_id_storage_blocks_content_parent_id_idx" ON "versioned_row_id_storage_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "versioned_row_id_storage_blocks_content_path_idx" ON "versioned_row_id_storage_blocks_content" USING btree ("_path");
  CREATE INDEX "versioned_row_id_storage_numeric_items_order_idx" ON "versioned_row_id_storage_numeric_items" USING btree ("_order");
  CREATE INDEX "versioned_row_id_storage_numeric_items_parent_id_idx" ON "versioned_row_id_storage_numeric_items" USING btree ("_parent_id");
  CREATE INDEX "versioned_row_id_storage_updated_at_idx" ON "versioned_row_id_storage" USING btree ("updated_at");
  CREATE INDEX "versioned_row_id_storage_created_at_idx" ON "versioned_row_id_storage" USING btree ("created_at");
  CREATE INDEX "_versioned_row_id_storage_v_version_items_order_idx" ON "_versioned_row_id_storage_v_version_items" USING btree ("_order");
  CREATE INDEX "_versioned_row_id_storage_v_version_items_parent_id_idx" ON "_versioned_row_id_storage_v_version_items" USING btree ("_parent_id");
  CREATE INDEX "_versioned_row_id_storage_v_blocks_content_order_idx" ON "_versioned_row_id_storage_v_blocks_content" USING btree ("_order");
  CREATE INDEX "_versioned_row_id_storage_v_blocks_content_parent_id_idx" ON "_versioned_row_id_storage_v_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "_versioned_row_id_storage_v_blocks_content_path_idx" ON "_versioned_row_id_storage_v_blocks_content" USING btree ("_path");
  CREATE INDEX "_versioned_row_id_storage_v_version_numeric_items_order_idx" ON "_versioned_row_id_storage_v_version_numeric_items" USING btree ("_order");
  CREATE INDEX "_versioned_row_id_storage_v_version_numeric_items_parent_id_idx" ON "_versioned_row_id_storage_v_version_numeric_items" USING btree ("_parent_id");
  CREATE INDEX "_versioned_row_id_storage_v_parent_idx" ON "_versioned_row_id_storage_v" USING btree ("parent_id");
  CREATE INDEX "_versioned_row_id_storage_v_version_version_updated_at_idx" ON "_versioned_row_id_storage_v" USING btree ("version_updated_at");
  CREATE INDEX "_versioned_row_id_storage_v_version_version_created_at_idx" ON "_versioned_row_id_storage_v" USING btree ("version_created_at");
  CREATE INDEX "_versioned_row_id_storage_v_created_at_idx" ON "_versioned_row_id_storage_v" USING btree ("created_at");
  CREATE INDEX "_versioned_row_id_storage_v_updated_at_idx" ON "_versioned_row_id_storage_v" USING btree ("updated_at");
  CREATE INDEX "write_input_blocks_content_items_order_idx" ON "write_input_blocks_content_items" USING btree ("_order");
  CREATE INDEX "write_input_blocks_content_items_parent_id_idx" ON "write_input_blocks_content_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "write_input_blocks_content_items_locales_locale_parent_id_un" ON "write_input_blocks_content_items_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "write_input_blocks_content_items_locales_parent_id_idx" ON "write_input_blocks_content_items_locales" USING btree ("_parent_id");
  CREATE INDEX "write_input_blocks_content_order_idx" ON "write_input_blocks_content" USING btree ("_order");
  CREATE INDEX "write_input_blocks_content_parent_id_idx" ON "write_input_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "write_input_blocks_content_path_idx" ON "write_input_blocks_content" USING btree ("_path");
  CREATE INDEX "write_input_updated_at_idx" ON "write_input" USING btree ("updated_at");
  CREATE INDEX "write_input_created_at_idx" ON "write_input" USING btree ("created_at");
  CREATE INDEX "_write_input_v_blocks_content_items_order_idx" ON "_write_input_v_blocks_content_items" USING btree ("_order");
  CREATE INDEX "_write_input_v_blocks_content_items_parent_id_idx" ON "_write_input_v_blocks_content_items" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_write_input_v_blocks_content_items_locales_locale_parent_id" ON "_write_input_v_blocks_content_items_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_write_input_v_blocks_content_items_locales_parent_id_idx" ON "_write_input_v_blocks_content_items_locales" USING btree ("_parent_id");
  CREATE INDEX "_write_input_v_blocks_content_order_idx" ON "_write_input_v_blocks_content" USING btree ("_order");
  CREATE INDEX "_write_input_v_blocks_content_parent_id_idx" ON "_write_input_v_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "_write_input_v_blocks_content_path_idx" ON "_write_input_v_blocks_content" USING btree ("_path");
  CREATE INDEX "_write_input_v_parent_idx" ON "_write_input_v" USING btree ("parent_id");
  CREATE INDEX "_write_input_v_version_version_updated_at_idx" ON "_write_input_v" USING btree ("version_updated_at");
  CREATE INDEX "_write_input_v_version_version_created_at_idx" ON "_write_input_v" USING btree ("version_created_at");
  CREATE INDEX "_write_input_v_created_at_idx" ON "_write_input_v" USING btree ("created_at");
  CREATE INDEX "_write_input_v_updated_at_idx" ON "_write_input_v" USING btree ("updated_at");
  CREATE INDEX "categories_simple_idx" ON "categories" USING btree ("simple_id");
  CREATE UNIQUE INDEX "categories_hideout_camera1_hideout_camera1_time1_image_idx" ON "categories" USING btree ("hideout_camera1_time1_image_id");
  CREATE INDEX "categories_updated_at_idx" ON "categories" USING btree ("updated_at");
  CREATE INDEX "categories_created_at_idx" ON "categories" USING btree ("created_at");
  CREATE INDEX "categories__status_idx" ON "categories" USING btree ("_status");
  CREATE INDEX "_categories_v_parent_idx" ON "_categories_v" USING btree ("parent_id");
  CREATE INDEX "_categories_v_version_version_simple_idx" ON "_categories_v" USING btree ("version_simple_id");
  CREATE INDEX "_categories_v_version_hideout_camera1_version_hideout_ca_idx" ON "_categories_v" USING btree ("version_hideout_camera1_time1_image_id");
  CREATE INDEX "_categories_v_version_version_updated_at_idx" ON "_categories_v" USING btree ("version_updated_at");
  CREATE INDEX "_categories_v_version_version_created_at_idx" ON "_categories_v" USING btree ("version_created_at");
  CREATE INDEX "_categories_v_version_version__status_idx" ON "_categories_v" USING btree ("version__status");
  CREATE INDEX "_categories_v_created_at_idx" ON "_categories_v" USING btree ("created_at");
  CREATE INDEX "_categories_v_updated_at_idx" ON "_categories_v" USING btree ("updated_at");
  CREATE INDEX "_categories_v_snapshot_idx" ON "_categories_v" USING btree ("snapshot");
  CREATE INDEX "_categories_v_published_locale_idx" ON "_categories_v" USING btree ("published_locale");
  CREATE INDEX "_categories_v_latest_idx" ON "_categories_v" USING btree ("latest");
  CREATE INDEX "simple_updated_at_idx" ON "simple" USING btree ("updated_at");
  CREATE INDEX "simple_created_at_idx" ON "simple" USING btree ("created_at");
  CREATE INDEX "draft_with_array_items_order_idx" ON "draft_with_array_items" USING btree ("_order");
  CREATE INDEX "draft_with_array_items_parent_id_idx" ON "draft_with_array_items" USING btree ("_parent_id");
  CREATE INDEX "draft_with_array_items_with_defaults_order_idx" ON "draft_with_array_items_with_defaults" USING btree ("_order");
  CREATE INDEX "draft_with_array_items_with_defaults_parent_id_idx" ON "draft_with_array_items_with_defaults" USING btree ("_parent_id");
  CREATE INDEX "draft_with_array_updated_at_idx" ON "draft_with_array" USING btree ("updated_at");
  CREATE INDEX "draft_with_array_created_at_idx" ON "draft_with_array" USING btree ("created_at");
  CREATE INDEX "draft_with_array__status_idx" ON "draft_with_array" USING btree ("_status");
  CREATE INDEX "_draft_with_array_v_version_items_order_idx" ON "_draft_with_array_v_version_items" USING btree ("_order");
  CREATE INDEX "_draft_with_array_v_version_items_parent_id_idx" ON "_draft_with_array_v_version_items" USING btree ("_parent_id");
  CREATE INDEX "_draft_with_array_v_version_items_with_defaults_order_idx" ON "_draft_with_array_v_version_items_with_defaults" USING btree ("_order");
  CREATE INDEX "_draft_with_array_v_version_items_with_defaults_parent_id_idx" ON "_draft_with_array_v_version_items_with_defaults" USING btree ("_parent_id");
  CREATE INDEX "_draft_with_array_v_parent_idx" ON "_draft_with_array_v" USING btree ("parent_id");
  CREATE INDEX "_draft_with_array_v_version_version_updated_at_idx" ON "_draft_with_array_v" USING btree ("version_updated_at");
  CREATE INDEX "_draft_with_array_v_version_version_created_at_idx" ON "_draft_with_array_v" USING btree ("version_created_at");
  CREATE INDEX "_draft_with_array_v_version_version__status_idx" ON "_draft_with_array_v" USING btree ("version__status");
  CREATE INDEX "_draft_with_array_v_created_at_idx" ON "_draft_with_array_v" USING btree ("created_at");
  CREATE INDEX "_draft_with_array_v_updated_at_idx" ON "_draft_with_array_v" USING btree ("updated_at");
  CREATE INDEX "_draft_with_array_v_snapshot_idx" ON "_draft_with_array_v" USING btree ("snapshot");
  CREATE INDEX "_draft_with_array_v_published_locale_idx" ON "_draft_with_array_v" USING btree ("published_locale");
  CREATE INDEX "_draft_with_array_v_latest_idx" ON "_draft_with_array_v" USING btree ("latest");
  CREATE INDEX "simple_localized_updated_at_idx" ON "simple_localized" USING btree ("updated_at");
  CREATE INDEX "simple_localized_created_at_idx" ON "simple_localized" USING btree ("created_at");
  CREATE UNIQUE INDEX "simple_localized_locales_locale_parent_id_unique" ON "simple_localized_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "simple_localized_locales_parent_id_idx" ON "simple_localized_locales" USING btree ("_parent_id");
  CREATE INDEX "categories_custom_id_updated_at_idx" ON "categories_custom_id" USING btree ("updated_at");
  CREATE INDEX "categories_custom_id_created_at_idx" ON "categories_custom_id" USING btree ("created_at");
  CREATE INDEX "categories_custom_id__status_idx" ON "categories_custom_id" USING btree ("_status");
  CREATE INDEX "_categories_custom_id_v_parent_idx" ON "_categories_custom_id_v" USING btree ("parent_id");
  CREATE INDEX "_categories_custom_id_v_version_version_updated_at_idx" ON "_categories_custom_id_v" USING btree ("version_updated_at");
  CREATE INDEX "_categories_custom_id_v_version_version_created_at_idx" ON "_categories_custom_id_v" USING btree ("version_created_at");
  CREATE INDEX "_categories_custom_id_v_version_version__status_idx" ON "_categories_custom_id_v" USING btree ("version__status");
  CREATE INDEX "_categories_custom_id_v_created_at_idx" ON "_categories_custom_id_v" USING btree ("created_at");
  CREATE INDEX "_categories_custom_id_v_updated_at_idx" ON "_categories_custom_id_v" USING btree ("updated_at");
  CREATE INDEX "_categories_custom_id_v_snapshot_idx" ON "_categories_custom_id_v" USING btree ("snapshot");
  CREATE INDEX "_categories_custom_id_v_published_locale_idx" ON "_categories_custom_id_v" USING btree ("published_locale");
  CREATE INDEX "_categories_custom_id_v_latest_idx" ON "_categories_custom_id_v" USING btree ("latest");
  CREATE INDEX "posts_blocks_block_fourth_order_idx" ON "posts_blocks_block_fourth" USING btree ("_order");
  CREATE INDEX "posts_blocks_block_fourth_parent_id_idx" ON "posts_blocks_block_fourth" USING btree ("_parent_id");
  CREATE INDEX "posts_blocks_block_fourth_path_idx" ON "posts_blocks_block_fourth" USING btree ("_path");
  CREATE INDEX "posts_blocks_block_third_order_idx" ON "posts_blocks_block_third" USING btree ("_order");
  CREATE INDEX "posts_blocks_block_third_parent_id_idx" ON "posts_blocks_block_third" USING btree ("_parent_id");
  CREATE INDEX "posts_blocks_block_third_path_idx" ON "posts_blocks_block_third" USING btree ("_path");
  CREATE INDEX "posts_array_with_i_ds_order_idx" ON "posts_array_with_i_ds" USING btree ("_order");
  CREATE INDEX "posts_array_with_i_ds_parent_id_idx" ON "posts_array_with_i_ds" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "posts_array_with_i_ds_locales_locale_parent_id_unique" ON "posts_array_with_i_ds_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "posts_array_with_i_ds_locales_parent_id_idx" ON "posts_array_with_i_ds_locales" USING btree ("_parent_id");
  CREATE INDEX "posts_array_with_i_ds_localized_order_idx" ON "posts_array_with_i_ds_localized" USING btree ("_order");
  CREATE INDEX "posts_array_with_i_ds_localized_parent_id_idx" ON "posts_array_with_i_ds_localized" USING btree ("_parent_id");
  CREATE INDEX "posts_array_with_i_ds_localized_locale_idx" ON "posts_array_with_i_ds_localized" USING btree ("_locale");
  CREATE INDEX "posts_blocks_block_first_order_idx" ON "posts_blocks_block_first" USING btree ("_order");
  CREATE INDEX "posts_blocks_block_first_parent_id_idx" ON "posts_blocks_block_first" USING btree ("_parent_id");
  CREATE INDEX "posts_blocks_block_first_path_idx" ON "posts_blocks_block_first" USING btree ("_path");
  CREATE INDEX "posts_category_idx" ON "posts" USING btree ("category_id");
  CREATE INDEX "posts_category_custom_i_d_idx" ON "posts" USING btree ("category_custom_i_d_id");
  CREATE INDEX "posts_updated_at_idx" ON "posts" USING btree ("updated_at");
  CREATE INDEX "posts_created_at_idx" ON "posts" USING btree ("created_at");
  CREATE UNIQUE INDEX "posts_locales_locale_parent_id_unique" ON "posts_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "posts_locales_parent_id_idx" ON "posts_locales" USING btree ("_parent_id");
  CREATE INDEX "posts_numbers_order_parent_idx" ON "posts_numbers" USING btree ("order","parent_id");
  CREATE INDEX "posts_rels_order_idx" ON "posts_rels" USING btree ("order");
  CREATE INDEX "posts_rels_parent_idx" ON "posts_rels" USING btree ("parent_id");
  CREATE INDEX "posts_rels_path_idx" ON "posts_rels" USING btree ("path");
  CREATE INDEX "posts_rels_locale_idx" ON "posts_rels" USING btree ("locale");
  CREATE INDEX "posts_rels_categories_id_idx" ON "posts_rels" USING btree ("categories_id","locale");
  CREATE INDEX "posts_rels_categories_custom_id_id_idx" ON "posts_rels" USING btree ("categories_custom_id_id","locale");
  CREATE INDEX "posts_rels_simple_id_idx" ON "posts_rels" USING btree ("simple_id","locale");
  CREATE INDEX "error_on_unnamed_fields_updated_at_idx" ON "error_on_unnamed_fields" USING btree ("updated_at");
  CREATE INDEX "error_on_unnamed_fields_created_at_idx" ON "error_on_unnamed_fields" USING btree ("created_at");
  CREATE INDEX "default_values_array_order_idx" ON "default_values_array" USING btree ("_order");
  CREATE INDEX "default_values_array_parent_id_idx" ON "default_values_array" USING btree ("_parent_id");
  CREATE INDEX "default_values_updated_at_idx" ON "default_values" USING btree ("updated_at");
  CREATE INDEX "default_values_created_at_idx" ON "default_values" USING btree ("created_at");
  CREATE INDEX "relation_a_updated_at_idx" ON "relation_a" USING btree ("updated_at");
  CREATE INDEX "relation_a_created_at_idx" ON "relation_a" USING btree ("created_at");
  CREATE INDEX "relation_b_relationship_idx" ON "relation_b" USING btree ("relationship_id");
  CREATE INDEX "relation_b_updated_at_idx" ON "relation_b" USING btree ("updated_at");
  CREATE INDEX "relation_b_created_at_idx" ON "relation_b" USING btree ("created_at");
  CREATE INDEX "pg_migrations_my_array_my_sub_array_order_idx" ON "pg_migrations_my_array_my_sub_array" USING btree ("_order");
  CREATE INDEX "pg_migrations_my_array_my_sub_array_parent_id_idx" ON "pg_migrations_my_array_my_sub_array" USING btree ("_parent_id");
  CREATE INDEX "pg_migrations_my_array_my_sub_array_relation3_idx" ON "pg_migrations_my_array_my_sub_array_locales" USING btree ("relation3_id","_locale");
  CREATE UNIQUE INDEX "pg_migrations_my_array_my_sub_array_locales_locale_parent_id" ON "pg_migrations_my_array_my_sub_array_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "pg_migrations_my_array_my_sub_array_locales_parent_id_idx" ON "pg_migrations_my_array_my_sub_array_locales" USING btree ("_parent_id");
  CREATE INDEX "pg_migrations_my_array_order_idx" ON "pg_migrations_my_array" USING btree ("_order");
  CREATE INDEX "pg_migrations_my_array_parent_id_idx" ON "pg_migrations_my_array" USING btree ("_parent_id");
  CREATE INDEX "pg_migrations_my_array_relation2_idx" ON "pg_migrations_my_array" USING btree ("relation2_id");
  CREATE INDEX "pg_migrations_blocks_my_block_order_idx" ON "pg_migrations_blocks_my_block" USING btree ("_order");
  CREATE INDEX "pg_migrations_blocks_my_block_parent_id_idx" ON "pg_migrations_blocks_my_block" USING btree ("_parent_id");
  CREATE INDEX "pg_migrations_blocks_my_block_path_idx" ON "pg_migrations_blocks_my_block" USING btree ("_path");
  CREATE INDEX "pg_migrations_blocks_my_block_relation5_idx" ON "pg_migrations_blocks_my_block" USING btree ("relation5_id");
  CREATE INDEX "pg_migrations_blocks_my_block_relation6_idx" ON "pg_migrations_blocks_my_block_locales" USING btree ("relation6_id","_locale");
  CREATE UNIQUE INDEX "pg_migrations_blocks_my_block_locales_locale_parent_id_uniqu" ON "pg_migrations_blocks_my_block_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "pg_migrations_blocks_my_block_locales_parent_id_idx" ON "pg_migrations_blocks_my_block_locales" USING btree ("_parent_id");
  CREATE INDEX "pg_migrations_relation1_idx" ON "pg_migrations" USING btree ("relation1_id");
  CREATE INDEX "pg_migrations_updated_at_idx" ON "pg_migrations" USING btree ("updated_at");
  CREATE INDEX "pg_migrations_created_at_idx" ON "pg_migrations" USING btree ("created_at");
  CREATE INDEX "pg_migrations_my_group_my_group_relation4_idx" ON "pg_migrations_locales" USING btree ("my_group_relation4_id","_locale");
  CREATE UNIQUE INDEX "pg_migrations_locales_locale_parent_id_unique" ON "pg_migrations_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "pg_migrations_locales_parent_id_idx" ON "pg_migrations_locales" USING btree ("_parent_id");
  CREATE INDEX "_pg_migrations_v_version_my_array_my_sub_array_order_idx" ON "_pg_migrations_v_version_my_array_my_sub_array" USING btree ("_order");
  CREATE INDEX "_pg_migrations_v_version_my_array_my_sub_array_parent_id_idx" ON "_pg_migrations_v_version_my_array_my_sub_array" USING btree ("_parent_id");
  CREATE INDEX "_pg_migrations_v_version_my_array_my_sub_array_relation3_idx" ON "_pg_migrations_v_version_my_array_my_sub_array_locales" USING btree ("relation3_id","_locale");
  CREATE UNIQUE INDEX "_pg_migrations_v_version_my_array_my_sub_array_locales_local" ON "_pg_migrations_v_version_my_array_my_sub_array_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pg_migrations_v_version_my_array_my_sub_array_locales_p_idx" ON "_pg_migrations_v_version_my_array_my_sub_array_locales" USING btree ("_parent_id");
  CREATE INDEX "_pg_migrations_v_version_my_array_order_idx" ON "_pg_migrations_v_version_my_array" USING btree ("_order");
  CREATE INDEX "_pg_migrations_v_version_my_array_parent_id_idx" ON "_pg_migrations_v_version_my_array" USING btree ("_parent_id");
  CREATE INDEX "_pg_migrations_v_version_my_array_relation2_idx" ON "_pg_migrations_v_version_my_array" USING btree ("relation2_id");
  CREATE INDEX "_pg_migrations_v_blocks_my_block_order_idx" ON "_pg_migrations_v_blocks_my_block" USING btree ("_order");
  CREATE INDEX "_pg_migrations_v_blocks_my_block_parent_id_idx" ON "_pg_migrations_v_blocks_my_block" USING btree ("_parent_id");
  CREATE INDEX "_pg_migrations_v_blocks_my_block_path_idx" ON "_pg_migrations_v_blocks_my_block" USING btree ("_path");
  CREATE INDEX "_pg_migrations_v_blocks_my_block_relation5_idx" ON "_pg_migrations_v_blocks_my_block" USING btree ("relation5_id");
  CREATE INDEX "_pg_migrations_v_blocks_my_block_relation6_idx" ON "_pg_migrations_v_blocks_my_block_locales" USING btree ("relation6_id","_locale");
  CREATE UNIQUE INDEX "_pg_migrations_v_blocks_my_block_locales_locale_parent_id_un" ON "_pg_migrations_v_blocks_my_block_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pg_migrations_v_blocks_my_block_locales_parent_id_idx" ON "_pg_migrations_v_blocks_my_block_locales" USING btree ("_parent_id");
  CREATE INDEX "_pg_migrations_v_parent_idx" ON "_pg_migrations_v" USING btree ("parent_id");
  CREATE INDEX "_pg_migrations_v_version_version_relation1_idx" ON "_pg_migrations_v" USING btree ("version_relation1_id");
  CREATE INDEX "_pg_migrations_v_version_version_updated_at_idx" ON "_pg_migrations_v" USING btree ("version_updated_at");
  CREATE INDEX "_pg_migrations_v_version_version_created_at_idx" ON "_pg_migrations_v" USING btree ("version_created_at");
  CREATE INDEX "_pg_migrations_v_created_at_idx" ON "_pg_migrations_v" USING btree ("created_at");
  CREATE INDEX "_pg_migrations_v_updated_at_idx" ON "_pg_migrations_v" USING btree ("updated_at");
  CREATE INDEX "_pg_migrations_v_version_my_group_version_my_group_relat_idx" ON "_pg_migrations_v_locales" USING btree ("version_my_group_relation4_id","_locale");
  CREATE UNIQUE INDEX "_pg_migrations_v_locales_locale_parent_id_unique" ON "_pg_migrations_v_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pg_migrations_v_locales_parent_id_idx" ON "_pg_migrations_v_locales" USING btree ("_parent_id");
  CREATE INDEX "customs_customSelect_order_idx" ON "customs_customSelect" USING btree ("order");
  CREATE INDEX "customs_customSelect_parent_idx" ON "customs_customSelect" USING btree ("parent_id");
  CREATE INDEX "customArrays_order_idx" ON "customArrays" USING btree ("_order");
  CREATE INDEX "customArrays_parent_id_idx" ON "customArrays" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "customArrays_locales_locale_parent_id_unique" ON "customArrays_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "customArrays_locales_parent_id_idx" ON "customArrays_locales" USING btree ("_parent_id");
  CREATE INDEX "customBlocks_order_idx" ON "customBlocks" USING btree ("_order");
  CREATE INDEX "customBlocks_parent_id_idx" ON "customBlocks" USING btree ("_parent_id");
  CREATE INDEX "customBlocks_path_idx" ON "customBlocks" USING btree ("_path");
  CREATE UNIQUE INDEX "customBlocks_locales_locale_parent_id_unique" ON "customBlocks_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "customBlocks_locales_parent_id_idx" ON "customBlocks_locales" USING btree ("_parent_id");
  CREATE INDEX "customs_updated_at_idx" ON "customs" USING btree ("updated_at");
  CREATE INDEX "customs_created_at_idx" ON "customs" USING btree ("created_at");
  CREATE INDEX "customs__status_idx" ON "customs" USING btree ("_status");
  CREATE UNIQUE INDEX "customs_locales_locale_parent_id_unique" ON "customs_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "customs_locales_parent_id_idx" ON "customs_locales" USING btree ("_parent_id");
  CREATE INDEX "customs_rels_order_idx" ON "customs_rels" USING btree ("order");
  CREATE INDEX "customs_rels_parent_idx" ON "customs_rels" USING btree ("parent_id");
  CREATE INDEX "customs_rels_path_idx" ON "customs_rels" USING btree ("path");
  CREATE INDEX "customs_rels_relation_a_id_idx" ON "customs_rels" USING btree ("relation_a_id");
  CREATE INDEX "__customs_v_version_customSelect_v_order_idx" ON "__customs_v_version_customSelect_v" USING btree ("order");
  CREATE INDEX "__customs_v_version_customSelect_v_parent_idx" ON "__customs_v_version_customSelect_v" USING btree ("parent_id");
  CREATE INDEX "_customArrays_v_order_idx" ON "_customArrays_v" USING btree ("_order");
  CREATE INDEX "_customArrays_v_parent_id_idx" ON "_customArrays_v" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_customArrays_v_locales_locale_parent_id_unique" ON "_customArrays_v_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_customArrays_v_locales_parent_id_idx" ON "_customArrays_v_locales" USING btree ("_parent_id");
  CREATE INDEX "_customBlocks_v_order_idx" ON "_customBlocks_v" USING btree ("_order");
  CREATE INDEX "_customBlocks_v_parent_id_idx" ON "_customBlocks_v" USING btree ("_parent_id");
  CREATE INDEX "_customBlocks_v_path_idx" ON "_customBlocks_v" USING btree ("_path");
  CREATE UNIQUE INDEX "_customBlocks_v_locales_locale_parent_id_unique" ON "_customBlocks_v_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_customBlocks_v_locales_parent_id_idx" ON "_customBlocks_v_locales" USING btree ("_parent_id");
  CREATE INDEX "_customs_v_parent_idx" ON "_customs_v" USING btree ("parent_id");
  CREATE INDEX "_customs_v_version_version_updated_at_idx" ON "_customs_v" USING btree ("version_updated_at");
  CREATE INDEX "_customs_v_version_version_created_at_idx" ON "_customs_v" USING btree ("version_created_at");
  CREATE INDEX "_customs_v_version_version__status_idx" ON "_customs_v" USING btree ("version__status");
  CREATE INDEX "_customs_v_created_at_idx" ON "_customs_v" USING btree ("created_at");
  CREATE INDEX "_customs_v_updated_at_idx" ON "_customs_v" USING btree ("updated_at");
  CREATE INDEX "_customs_v_snapshot_idx" ON "_customs_v" USING btree ("snapshot");
  CREATE INDEX "_customs_v_published_locale_idx" ON "_customs_v" USING btree ("published_locale");
  CREATE INDEX "_customs_v_latest_idx" ON "_customs_v" USING btree ("latest");
  CREATE UNIQUE INDEX "_customs_v_locales_locale_parent_id_unique" ON "_customs_v_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_customs_v_locales_parent_id_idx" ON "_customs_v_locales" USING btree ("_parent_id");
  CREATE INDEX "_customs_v_rels_order_idx" ON "_customs_v_rels" USING btree ("order");
  CREATE INDEX "_customs_v_rels_parent_idx" ON "_customs_v_rels" USING btree ("parent_id");
  CREATE INDEX "_customs_v_rels_path_idx" ON "_customs_v_rels" USING btree ("path");
  CREATE INDEX "_customs_v_rels_relation_a_id_idx" ON "_customs_v_rels" USING btree ("relation_a_id");
  CREATE INDEX "places_updated_at_idx" ON "places" USING btree ("updated_at");
  CREATE INDEX "places_created_at_idx" ON "places" USING btree ("created_at");
  CREATE INDEX "virtual_relations_post_idx" ON "virtual_relations" USING btree ("post_id");
  CREATE INDEX "virtual_relations_custom_i_d_idx" ON "virtual_relations" USING btree ("custom_i_d_id");
  CREATE INDEX "virtual_relations_updated_at_idx" ON "virtual_relations" USING btree ("updated_at");
  CREATE INDEX "virtual_relations_created_at_idx" ON "virtual_relations" USING btree ("created_at");
  CREATE INDEX "virtual_relations__status_idx" ON "virtual_relations" USING btree ("_status");
  CREATE INDEX "virtual_relations_rels_order_idx" ON "virtual_relations_rels" USING btree ("order");
  CREATE INDEX "virtual_relations_rels_parent_idx" ON "virtual_relations_rels" USING btree ("parent_id");
  CREATE INDEX "virtual_relations_rels_path_idx" ON "virtual_relations_rels" USING btree ("path");
  CREATE INDEX "virtual_relations_rels_posts_id_idx" ON "virtual_relations_rels" USING btree ("posts_id");
  CREATE INDEX "_virtual_relations_v_parent_idx" ON "_virtual_relations_v" USING btree ("parent_id");
  CREATE INDEX "_virtual_relations_v_version_version_post_idx" ON "_virtual_relations_v" USING btree ("version_post_id");
  CREATE INDEX "_virtual_relations_v_version_version_custom_i_d_idx" ON "_virtual_relations_v" USING btree ("version_custom_i_d_id");
  CREATE INDEX "_virtual_relations_v_version_version_updated_at_idx" ON "_virtual_relations_v" USING btree ("version_updated_at");
  CREATE INDEX "_virtual_relations_v_version_version_created_at_idx" ON "_virtual_relations_v" USING btree ("version_created_at");
  CREATE INDEX "_virtual_relations_v_version_version__status_idx" ON "_virtual_relations_v" USING btree ("version__status");
  CREATE INDEX "_virtual_relations_v_created_at_idx" ON "_virtual_relations_v" USING btree ("created_at");
  CREATE INDEX "_virtual_relations_v_updated_at_idx" ON "_virtual_relations_v" USING btree ("updated_at");
  CREATE INDEX "_virtual_relations_v_snapshot_idx" ON "_virtual_relations_v" USING btree ("snapshot");
  CREATE INDEX "_virtual_relations_v_published_locale_idx" ON "_virtual_relations_v" USING btree ("published_locale");
  CREATE INDEX "_virtual_relations_v_latest_idx" ON "_virtual_relations_v" USING btree ("latest");
  CREATE INDEX "_virtual_relations_v_rels_order_idx" ON "_virtual_relations_v_rels" USING btree ("order");
  CREATE INDEX "_virtual_relations_v_rels_parent_idx" ON "_virtual_relations_v_rels" USING btree ("parent_id");
  CREATE INDEX "_virtual_relations_v_rels_path_idx" ON "_virtual_relations_v_rels" USING btree ("path");
  CREATE INDEX "_virtual_relations_v_rels_posts_id_idx" ON "_virtual_relations_v_rels" USING btree ("posts_id");
  CREATE INDEX "fields_persistance_blocks_block_with_virtual_order_idx" ON "fields_persistance_blocks_block_with_virtual" USING btree ("_order");
  CREATE INDEX "fields_persistance_blocks_block_with_virtual_parent_id_idx" ON "fields_persistance_blocks_block_with_virtual" USING btree ("_parent_id");
  CREATE INDEX "fields_persistance_blocks_block_with_virtual_path_idx" ON "fields_persistance_blocks_block_with_virtual" USING btree ("_path");
  CREATE INDEX "fields_persistance_updated_at_idx" ON "fields_persistance" USING btree ("updated_at");
  CREATE INDEX "fields_persistance_created_at_idx" ON "fields_persistance" USING btree ("created_at");
  CREATE INDEX "custom_ids_updated_at_idx" ON "custom_ids" USING btree ("updated_at");
  CREATE INDEX "custom_ids_created_at_idx" ON "custom_ids" USING btree ("created_at");
  CREATE INDEX "custom_ids__status_idx" ON "custom_ids" USING btree ("_status");
  CREATE INDEX "_custom_ids_v_parent_idx" ON "_custom_ids_v" USING btree ("parent_id");
  CREATE INDEX "_custom_ids_v_version_version_updated_at_idx" ON "_custom_ids_v" USING btree ("version_updated_at");
  CREATE INDEX "_custom_ids_v_version_version_created_at_idx" ON "_custom_ids_v" USING btree ("version_created_at");
  CREATE INDEX "_custom_ids_v_version_version__status_idx" ON "_custom_ids_v" USING btree ("version__status");
  CREATE INDEX "_custom_ids_v_created_at_idx" ON "_custom_ids_v" USING btree ("created_at");
  CREATE INDEX "_custom_ids_v_updated_at_idx" ON "_custom_ids_v" USING btree ("updated_at");
  CREATE INDEX "_custom_ids_v_snapshot_idx" ON "_custom_ids_v" USING btree ("snapshot");
  CREATE INDEX "_custom_ids_v_published_locale_idx" ON "_custom_ids_v" USING btree ("published_locale");
  CREATE INDEX "_custom_ids_v_latest_idx" ON "_custom_ids_v" USING btree ("latest");
  CREATE INDEX "fake_custom_ids_updated_at_idx" ON "fake_custom_ids" USING btree ("updated_at");
  CREATE INDEX "fake_custom_ids_created_at_idx" ON "fake_custom_ids" USING btree ("created_at");
  CREATE INDEX "relationships_migration_relationship_idx" ON "relationships_migration" USING btree ("relationship_id");
  CREATE INDEX "relationships_migration_updated_at_idx" ON "relationships_migration" USING btree ("updated_at");
  CREATE INDEX "relationships_migration_created_at_idx" ON "relationships_migration" USING btree ("created_at");
  CREATE INDEX "relationships_migration_rels_order_idx" ON "relationships_migration_rels" USING btree ("order");
  CREATE INDEX "relationships_migration_rels_parent_idx" ON "relationships_migration_rels" USING btree ("parent_id");
  CREATE INDEX "relationships_migration_rels_path_idx" ON "relationships_migration_rels" USING btree ("path");
  CREATE INDEX "relationships_migration_rels_default_values_id_idx" ON "relationships_migration_rels" USING btree ("default_values_id");
  CREATE INDEX "_relationships_migration_v_parent_idx" ON "_relationships_migration_v" USING btree ("parent_id");
  CREATE INDEX "_relationships_migration_v_version_version_relationship_idx" ON "_relationships_migration_v" USING btree ("version_relationship_id");
  CREATE INDEX "_relationships_migration_v_version_version_updated_at_idx" ON "_relationships_migration_v" USING btree ("version_updated_at");
  CREATE INDEX "_relationships_migration_v_version_version_created_at_idx" ON "_relationships_migration_v" USING btree ("version_created_at");
  CREATE INDEX "_relationships_migration_v_created_at_idx" ON "_relationships_migration_v" USING btree ("created_at");
  CREATE INDEX "_relationships_migration_v_updated_at_idx" ON "_relationships_migration_v" USING btree ("updated_at");
  CREATE INDEX "_relationships_migration_v_rels_order_idx" ON "_relationships_migration_v_rels" USING btree ("order");
  CREATE INDEX "_relationships_migration_v_rels_parent_idx" ON "_relationships_migration_v_rels" USING btree ("parent_id");
  CREATE INDEX "_relationships_migration_v_rels_path_idx" ON "_relationships_migration_v_rels" USING btree ("path");
  CREATE INDEX "_relationships_migration_v_rels_default_values_id_idx" ON "_relationships_migration_v_rels" USING btree ("default_values_id");
  CREATE INDEX "compound_indexes_updated_at_idx" ON "compound_indexes" USING btree ("updated_at");
  CREATE INDEX "compound_indexes_created_at_idx" ON "compound_indexes" USING btree ("created_at");
  CREATE UNIQUE INDEX "one_two_idx" ON "compound_indexes" USING btree ("one","two");
  CREATE UNIQUE INDEX "three_group_four_idx" ON "compound_indexes" USING btree ("three","group_four");
  CREATE INDEX "short_nested_1_order_idx" ON "short_nested_1" USING btree ("_order");
  CREATE INDEX "short_nested_1_parent_id_idx" ON "short_nested_1" USING btree ("_parent_id");
  CREATE INDEX "shortname_order_idx" ON "shortname" USING btree ("_order");
  CREATE INDEX "shortname_parent_id_idx" ON "shortname" USING btree ("_parent_id");
  CREATE INDEX "aliases_updated_at_idx" ON "aliases" USING btree ("updated_at");
  CREATE INDEX "aliases_created_at_idx" ON "aliases" USING btree ("created_at");
  CREATE INDEX "blocks_docs_blocks_cta_order_idx" ON "blocks_docs_blocks_cta" USING btree ("_order");
  CREATE INDEX "blocks_docs_blocks_cta_parent_id_idx" ON "blocks_docs_blocks_cta" USING btree ("_parent_id");
  CREATE INDEX "blocks_docs_blocks_cta_path_idx" ON "blocks_docs_blocks_cta" USING btree ("_path");
  CREATE INDEX "blocks_docs_blocks_cta_locale_idx" ON "blocks_docs_blocks_cta" USING btree ("_locale");
  CREATE INDEX "blocks_docs_blocks_cta_2_order_idx" ON "blocks_docs_blocks_cta_2" USING btree ("_order");
  CREATE INDEX "blocks_docs_blocks_cta_2_parent_id_idx" ON "blocks_docs_blocks_cta_2" USING btree ("_parent_id");
  CREATE INDEX "blocks_docs_blocks_cta_2_path_idx" ON "blocks_docs_blocks_cta_2" USING btree ("_path");
  CREATE INDEX "blocks_docs_updated_at_idx" ON "blocks_docs" USING btree ("updated_at");
  CREATE INDEX "blocks_docs_created_at_idx" ON "blocks_docs" USING btree ("created_at");
  CREATE UNIQUE INDEX "unique_fields_slug_field_idx" ON "unique_fields" USING btree ("slug_field");
  CREATE INDEX "unique_fields_updated_at_idx" ON "unique_fields" USING btree ("updated_at");
  CREATE INDEX "unique_fields_created_at_idx" ON "unique_fields" USING btree ("created_at");
  CREATE INDEX "select_has_many_roles_order_idx" ON "select_has_many_roles" USING btree ("order");
  CREATE INDEX "select_has_many_roles_parent_idx" ON "select_has_many_roles" USING btree ("parent_id");
  CREATE INDEX "select_has_many_food_order_idx" ON "select_has_many_food" USING btree ("order");
  CREATE INDEX "select_has_many_food_parent_idx" ON "select_has_many_food" USING btree ("parent_id");
  CREATE INDEX "select_has_many_updated_at_idx" ON "select_has_many" USING btree ("updated_at");
  CREATE INDEX "select_has_many_created_at_idx" ON "select_has_many" USING btree ("created_at");
  CREATE INDEX "reserved_field_names_locales_order_idx" ON "reserved_field_names_locales" USING btree ("_order");
  CREATE INDEX "reserved_field_names_locales_parent_id_idx" ON "reserved_field_names_locales" USING btree ("_parent_id");
  CREATE INDEX "reserved_field_names_numbers_order_idx" ON "reserved_field_names_numbers" USING btree ("_order");
  CREATE INDEX "reserved_field_names_numbers_parent_id_idx" ON "reserved_field_names_numbers" USING btree ("_parent_id");
  CREATE INDEX "reserved_field_names_texts_order_idx" ON "reserved_field_names_texts" USING btree ("_order");
  CREATE INDEX "reserved_field_names_texts_parent_id_idx" ON "reserved_field_names_texts" USING btree ("_parent_id");
  CREATE INDEX "reserved_field_names_rels_order_idx" ON "reserved_field_names_rels" USING btree ("_order");
  CREATE INDEX "reserved_field_names_rels_parent_id_idx" ON "reserved_field_names_rels" USING btree ("_parent_id");
  CREATE INDEX "reserved_field_names_updated_at_idx" ON "reserved_field_names" USING btree ("updated_at");
  CREATE INDEX "reserved_field_names_created_at_idx" ON "reserved_field_names" USING btree ("created_at");
  CREATE INDEX "reserved_field_name_clashes_localized_scores_order_idx" ON "reserved_field_name_clashes_localized_scores" USING btree ("_order");
  CREATE INDEX "reserved_field_name_clashes_localized_scores_parent_id_idx" ON "reserved_field_name_clashes_localized_scores" USING btree ("_parent_id");
  CREATE INDEX "reserved_field_name_clashes_numbers_order_parent_idx" ON "reserved_field_name_clashes_numbers" USING btree ("order","parent_id");
  CREATE INDEX "reserved_field_name_clashes_numbers_locale_parent" ON "reserved_field_name_clashes_numbers" USING btree ("locale","parent_id");
  CREATE INDEX "reserved_field_name_clashes_numbers_field_order_idx" ON "reserved_field_name_clashes_numbers_field" USING btree ("_order");
  CREATE INDEX "reserved_field_name_clashes_numbers_field_parent_id_idx" ON "reserved_field_name_clashes_numbers_field" USING btree ("_parent_id");
  CREATE INDEX "reserved_field_name_clashes_updated_at_idx" ON "reserved_field_name_clashes" USING btree ("updated_at");
  CREATE INDEX "reserved_field_name_clashes_created_at_idx" ON "reserved_field_name_clashes" USING btree ("created_at");
  CREATE INDEX "reserved_field_name_clashes__status_idx" ON "reserved_field_name_clashes" USING btree ("_status");
  CREATE INDEX "_reserved_field_name_clashes_v_version_localized_s_92a5336c_idx" ON "_reserved_field_name_clashes_v_version_localized_scores" USING btree ("_order");
  CREATE INDEX "_reserved_field_name_clashes_v_version_localized_s_c3b4195c_idx" ON "_reserved_field_name_clashes_v_version_localized_scores" USING btree ("_parent_id");
  CREATE INDEX "_reserved_field_name_clashes_v_version_numbers_order_idx" ON "_reserved_field_name_clashes_v_version_numbers" USING btree ("_order");
  CREATE INDEX "_reserved_field_name_clashes_v_version_numbers_parent_id_idx" ON "_reserved_field_name_clashes_v_version_numbers" USING btree ("_parent_id");
  CREATE INDEX "_reserved_field_name_clashes_v_version_numbers_field_order_idx" ON "_reserved_field_name_clashes_v_version_numbers_field" USING btree ("_order");
  CREATE INDEX "_reserved_field_name_clashes_v_version_numbers_fie_7a413014_idx" ON "_reserved_field_name_clashes_v_version_numbers_field" USING btree ("_parent_id");
  CREATE INDEX "_reserved_field_name_clashes_v_parent_idx" ON "_reserved_field_name_clashes_v" USING btree ("parent_id");
  CREATE INDEX "_reserved_field_name_clashes_v_version_version_updated_a_idx" ON "_reserved_field_name_clashes_v" USING btree ("version_updated_at");
  CREATE INDEX "_reserved_field_name_clashes_v_version_version_created_a_idx" ON "_reserved_field_name_clashes_v" USING btree ("version_created_at");
  CREATE INDEX "_reserved_field_name_clashes_v_version_version__status_idx" ON "_reserved_field_name_clashes_v" USING btree ("version__status");
  CREATE INDEX "_reserved_field_name_clashes_v_created_at_idx" ON "_reserved_field_name_clashes_v" USING btree ("created_at");
  CREATE INDEX "_reserved_field_name_clashes_v_updated_at_idx" ON "_reserved_field_name_clashes_v" USING btree ("updated_at");
  CREATE INDEX "_reserved_field_name_clashes_v_snapshot_idx" ON "_reserved_field_name_clashes_v" USING btree ("snapshot");
  CREATE INDEX "_reserved_field_name_clashes_v_published_locale_idx" ON "_reserved_field_name_clashes_v" USING btree ("published_locale");
  CREATE INDEX "_reserved_field_name_clashes_v_latest_idx" ON "_reserved_field_name_clashes_v" USING btree ("latest");
  CREATE INDEX "_reserved_field_name_clashes_v_numbers_order_parent_idx" ON "_reserved_field_name_clashes_v_numbers" USING btree ("order","parent_id");
  CREATE INDEX "_reserved_field_name_clashes_v_numbers_locale_parent" ON "_reserved_field_name_clashes_v_numbers" USING btree ("locale","parent_id");
  CREATE INDEX "virtual_linked_tenants_updated_at_idx" ON "virtual_linked_tenants" USING btree ("updated_at");
  CREATE INDEX "virtual_linked_tenants_created_at_idx" ON "virtual_linked_tenants" USING btree ("created_at");
  CREATE INDEX "virtual_linked_roles_project_idx" ON "virtual_linked_roles" USING btree ("project_id");
  CREATE INDEX "virtual_linked_roles_tenant_idx" ON "virtual_linked_roles" USING btree ("tenant_id");
  CREATE INDEX "virtual_linked_roles_updated_at_idx" ON "virtual_linked_roles" USING btree ("updated_at");
  CREATE INDEX "virtual_linked_roles_created_at_idx" ON "virtual_linked_roles" USING btree ("created_at");
  CREATE INDEX "virtual_linked_projects_updated_at_idx" ON "virtual_linked_projects" USING btree ("updated_at");
  CREATE INDEX "virtual_linked_projects_created_at_idx" ON "virtual_linked_projects" USING btree ("created_at");
  CREATE UNIQUE INDEX "payload_kv_key_idx" ON "payload_kv" USING btree ("key");
  CREATE INDEX "users_sessions_order_idx" ON "users_sessions" USING btree ("_order");
  CREATE INDEX "users_sessions_parent_id_idx" ON "users_sessions" USING btree ("_parent_id");
  CREATE INDEX "users_updated_at_idx" ON "users" USING btree ("updated_at");
  CREATE INDEX "users_created_at_idx" ON "users" USING btree ("created_at");
  CREATE UNIQUE INDEX "users_email_idx" ON "users" USING btree ("email");
  CREATE INDEX "payload_locked_documents_global_slug_idx" ON "payload_locked_documents" USING btree ("global_slug");
  CREATE INDEX "payload_locked_documents_updated_at_idx" ON "payload_locked_documents" USING btree ("updated_at");
  CREATE INDEX "payload_locked_documents_created_at_idx" ON "payload_locked_documents" USING btree ("created_at");
  CREATE INDEX "payload_locked_documents_rels_order_idx" ON "payload_locked_documents_rels" USING btree ("order");
  CREATE INDEX "payload_locked_documents_rels_parent_idx" ON "payload_locked_documents_rels" USING btree ("parent_id");
  CREATE INDEX "payload_locked_documents_rels_path_idx" ON "payload_locked_documents_rels" USING btree ("path");
  CREATE INDEX "payload_locked_documents_rels_row_id_storage_id_idx" ON "payload_locked_documents_rels" USING btree ("row_id_storage_id");
  CREATE INDEX "payload_locked_documents_rels_versioned_row_id_storage_i_idx" ON "payload_locked_documents_rels" USING btree ("versioned_row_id_storage_id");
  CREATE INDEX "payload_locked_documents_rels_write_input_id_idx" ON "payload_locked_documents_rels" USING btree ("write_input_id");
  CREATE INDEX "payload_locked_documents_rels_no_time_stamps_id_idx" ON "payload_locked_documents_rels" USING btree ("no_time_stamps_id");
  CREATE INDEX "payload_locked_documents_rels_categories_id_idx" ON "payload_locked_documents_rels" USING btree ("categories_id");
  CREATE INDEX "payload_locked_documents_rels_simple_id_idx" ON "payload_locked_documents_rels" USING btree ("simple_id");
  CREATE INDEX "payload_locked_documents_rels_draft_with_array_id_idx" ON "payload_locked_documents_rels" USING btree ("draft_with_array_id");
  CREATE INDEX "payload_locked_documents_rels_simple_localized_id_idx" ON "payload_locked_documents_rels" USING btree ("simple_localized_id");
  CREATE INDEX "payload_locked_documents_rels_categories_custom_id_id_idx" ON "payload_locked_documents_rels" USING btree ("categories_custom_id_id");
  CREATE INDEX "payload_locked_documents_rels_posts_id_idx" ON "payload_locked_documents_rels" USING btree ("posts_id");
  CREATE INDEX "payload_locked_documents_rels_error_on_unnamed_fields_id_idx" ON "payload_locked_documents_rels" USING btree ("error_on_unnamed_fields_id");
  CREATE INDEX "payload_locked_documents_rels_default_values_id_idx" ON "payload_locked_documents_rels" USING btree ("default_values_id");
  CREATE INDEX "payload_locked_documents_rels_relation_a_id_idx" ON "payload_locked_documents_rels" USING btree ("relation_a_id");
  CREATE INDEX "payload_locked_documents_rels_relation_b_id_idx" ON "payload_locked_documents_rels" USING btree ("relation_b_id");
  CREATE INDEX "payload_locked_documents_rels_pg_migrations_id_idx" ON "payload_locked_documents_rels" USING btree ("pg_migrations_id");
  CREATE INDEX "payload_locked_documents_rels_customs_id_idx" ON "payload_locked_documents_rels" USING btree ("customs_id");
  CREATE INDEX "payload_locked_documents_rels_places_id_idx" ON "payload_locked_documents_rels" USING btree ("places_id");
  CREATE INDEX "payload_locked_documents_rels_virtual_relations_id_idx" ON "payload_locked_documents_rels" USING btree ("virtual_relations_id");
  CREATE INDEX "payload_locked_documents_rels_fields_persistance_id_idx" ON "payload_locked_documents_rels" USING btree ("fields_persistance_id");
  CREATE INDEX "payload_locked_documents_rels_custom_ids_id_idx" ON "payload_locked_documents_rels" USING btree ("custom_ids_id");
  CREATE INDEX "payload_locked_documents_rels_fake_custom_ids_id_idx" ON "payload_locked_documents_rels" USING btree ("fake_custom_ids_id");
  CREATE INDEX "payload_locked_documents_rels_relationships_migration_id_idx" ON "payload_locked_documents_rels" USING btree ("relationships_migration_id");
  CREATE INDEX "payload_locked_documents_rels_compound_indexes_id_idx" ON "payload_locked_documents_rels" USING btree ("compound_indexes_id");
  CREATE INDEX "payload_locked_documents_rels_aliases_id_idx" ON "payload_locked_documents_rels" USING btree ("aliases_id");
  CREATE INDEX "payload_locked_documents_rels_blocks_docs_id_idx" ON "payload_locked_documents_rels" USING btree ("blocks_docs_id");
  CREATE INDEX "payload_locked_documents_rels_unique_fields_id_idx" ON "payload_locked_documents_rels" USING btree ("unique_fields_id");
  CREATE INDEX "payload_locked_documents_rels_select_has_many_id_idx" ON "payload_locked_documents_rels" USING btree ("select_has_many_id");
  CREATE INDEX "payload_locked_documents_rels_reserved_field_names_id_idx" ON "payload_locked_documents_rels" USING btree ("reserved_field_names_id");
  CREATE INDEX "payload_locked_documents_rels_reserved_field_name_clashe_idx" ON "payload_locked_documents_rels" USING btree ("reserved_field_name_clashes_id");
  CREATE INDEX "payload_locked_documents_rels_virtual_linked_tenants_id_idx" ON "payload_locked_documents_rels" USING btree ("virtual_linked_tenants_id");
  CREATE INDEX "payload_locked_documents_rels_virtual_linked_roles_id_idx" ON "payload_locked_documents_rels" USING btree ("virtual_linked_roles_id");
  CREATE INDEX "payload_locked_documents_rels_virtual_linked_projects_id_idx" ON "payload_locked_documents_rels" USING btree ("virtual_linked_projects_id");
  CREATE INDEX "payload_locked_documents_rels_users_id_idx" ON "payload_locked_documents_rels" USING btree ("users_id");
  CREATE INDEX "payload_preferences_key_idx" ON "payload_preferences" USING btree ("key");
  CREATE INDEX "payload_preferences_updated_at_idx" ON "payload_preferences" USING btree ("updated_at");
  CREATE INDEX "payload_preferences_created_at_idx" ON "payload_preferences" USING btree ("created_at");
  CREATE INDEX "payload_preferences_rels_order_idx" ON "payload_preferences_rels" USING btree ("order");
  CREATE INDEX "payload_preferences_rels_parent_idx" ON "payload_preferences_rels" USING btree ("parent_id");
  CREATE INDEX "payload_preferences_rels_path_idx" ON "payload_preferences_rels" USING btree ("path");
  CREATE INDEX "payload_preferences_rels_users_id_idx" ON "payload_preferences_rels" USING btree ("users_id");
  CREATE INDEX "payload_migrations_updated_at_idx" ON "payload_migrations" USING btree ("updated_at");
  CREATE INDEX "payload_migrations_created_at_idx" ON "payload_migrations" USING btree ("created_at");
  CREATE INDEX "row_id_storage_global_items_order_idx" ON "row_id_storage_global_items" USING btree ("_order");
  CREATE INDEX "row_id_storage_global_items_parent_id_idx" ON "row_id_storage_global_items" USING btree ("_parent_id");
  CREATE INDEX "row_id_storage_global_blocks_content_order_idx" ON "row_id_storage_global_blocks_content" USING btree ("_order");
  CREATE INDEX "row_id_storage_global_blocks_content_parent_id_idx" ON "row_id_storage_global_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "row_id_storage_global_blocks_content_path_idx" ON "row_id_storage_global_blocks_content" USING btree ("_path");
  CREATE INDEX "row_id_storage_global_numeric_items_order_idx" ON "row_id_storage_global_numeric_items" USING btree ("_order");
  CREATE INDEX "row_id_storage_global_numeric_items_parent_id_idx" ON "row_id_storage_global_numeric_items" USING btree ("_parent_id");
  CREATE INDEX "versioned_row_id_global_items_order_idx" ON "versioned_row_id_global_items" USING btree ("_order");
  CREATE INDEX "versioned_row_id_global_items_parent_id_idx" ON "versioned_row_id_global_items" USING btree ("_parent_id");
  CREATE INDEX "versioned_row_id_global_blocks_content_order_idx" ON "versioned_row_id_global_blocks_content" USING btree ("_order");
  CREATE INDEX "versioned_row_id_global_blocks_content_parent_id_idx" ON "versioned_row_id_global_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "versioned_row_id_global_blocks_content_path_idx" ON "versioned_row_id_global_blocks_content" USING btree ("_path");
  CREATE INDEX "versioned_row_id_global_numeric_items_order_idx" ON "versioned_row_id_global_numeric_items" USING btree ("_order");
  CREATE INDEX "versioned_row_id_global_numeric_items_parent_id_idx" ON "versioned_row_id_global_numeric_items" USING btree ("_parent_id");
  CREATE INDEX "_versioned_row_id_global_v_version_items_order_idx" ON "_versioned_row_id_global_v_version_items" USING btree ("_order");
  CREATE INDEX "_versioned_row_id_global_v_version_items_parent_id_idx" ON "_versioned_row_id_global_v_version_items" USING btree ("_parent_id");
  CREATE INDEX "_versioned_row_id_global_v_blocks_content_order_idx" ON "_versioned_row_id_global_v_blocks_content" USING btree ("_order");
  CREATE INDEX "_versioned_row_id_global_v_blocks_content_parent_id_idx" ON "_versioned_row_id_global_v_blocks_content" USING btree ("_parent_id");
  CREATE INDEX "_versioned_row_id_global_v_blocks_content_path_idx" ON "_versioned_row_id_global_v_blocks_content" USING btree ("_path");
  CREATE INDEX "_versioned_row_id_global_v_version_numeric_items_order_idx" ON "_versioned_row_id_global_v_version_numeric_items" USING btree ("_order");
  CREATE INDEX "_versioned_row_id_global_v_version_numeric_items_parent_id_idx" ON "_versioned_row_id_global_v_version_numeric_items" USING btree ("_parent_id");
  CREATE INDEX "_versioned_row_id_global_v_created_at_idx" ON "_versioned_row_id_global_v" USING btree ("created_at");
  CREATE INDEX "_versioned_row_id_global_v_updated_at_idx" ON "_versioned_row_id_global_v" USING btree ("updated_at");
  CREATE INDEX "header_items_lvl4_order_idx" ON "header_items_lvl4" USING btree ("_order");
  CREATE INDEX "header_items_lvl4_parent_id_idx" ON "header_items_lvl4" USING btree ("_parent_id");
  CREATE INDEX "header_items_lvl3_order_idx" ON "header_items_lvl3" USING btree ("_order");
  CREATE INDEX "header_items_lvl3_parent_id_idx" ON "header_items_lvl3" USING btree ("_parent_id");
  CREATE INDEX "header_items_lvl2_order_idx" ON "header_items_lvl2" USING btree ("_order");
  CREATE INDEX "header_items_lvl2_parent_id_idx" ON "header_items_lvl2" USING btree ("_parent_id");
  CREATE INDEX "header_items_lvl1_order_idx" ON "header_items_lvl1" USING btree ("_order");
  CREATE INDEX "header_items_lvl1_parent_id_idx" ON "header_items_lvl1" USING btree ("_parent_id");
  CREATE INDEX "_customGlobal_v_created_at_idx" ON "_customGlobal_v" USING btree ("created_at");
  CREATE INDEX "_customGlobal_v_updated_at_idx" ON "_customGlobal_v" USING btree ("updated_at");
  CREATE INDEX "virtual_relation_global_post_idx" ON "virtual_relation_global" USING btree ("post_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "row_id_storage_items" CASCADE;
  DROP TABLE "row_id_storage_blocks_content" CASCADE;
  DROP TABLE "row_id_storage_numeric_items" CASCADE;
  DROP TABLE "row_id_storage" CASCADE;
  DROP TABLE "versioned_row_id_storage_items" CASCADE;
  DROP TABLE "versioned_row_id_storage_blocks_content" CASCADE;
  DROP TABLE "versioned_row_id_storage_numeric_items" CASCADE;
  DROP TABLE "versioned_row_id_storage" CASCADE;
  DROP TABLE "_versioned_row_id_storage_v_version_items" CASCADE;
  DROP TABLE "_versioned_row_id_storage_v_blocks_content" CASCADE;
  DROP TABLE "_versioned_row_id_storage_v_version_numeric_items" CASCADE;
  DROP TABLE "_versioned_row_id_storage_v" CASCADE;
  DROP TABLE "write_input_blocks_content_items" CASCADE;
  DROP TABLE "write_input_blocks_content_items_locales" CASCADE;
  DROP TABLE "write_input_blocks_content" CASCADE;
  DROP TABLE "write_input" CASCADE;
  DROP TABLE "_write_input_v_blocks_content_items" CASCADE;
  DROP TABLE "_write_input_v_blocks_content_items_locales" CASCADE;
  DROP TABLE "_write_input_v_blocks_content" CASCADE;
  DROP TABLE "_write_input_v" CASCADE;
  DROP TABLE "no_time_stamps" CASCADE;
  DROP TABLE "categories" CASCADE;
  DROP TABLE "_categories_v" CASCADE;
  DROP TABLE "simple" CASCADE;
  DROP TABLE "draft_with_array_items" CASCADE;
  DROP TABLE "draft_with_array_items_with_defaults" CASCADE;
  DROP TABLE "draft_with_array" CASCADE;
  DROP TABLE "_draft_with_array_v_version_items" CASCADE;
  DROP TABLE "_draft_with_array_v_version_items_with_defaults" CASCADE;
  DROP TABLE "_draft_with_array_v" CASCADE;
  DROP TABLE "simple_localized" CASCADE;
  DROP TABLE "simple_localized_locales" CASCADE;
  DROP TABLE "categories_custom_id" CASCADE;
  DROP TABLE "_categories_custom_id_v" CASCADE;
  DROP TABLE "posts_blocks_block_fourth" CASCADE;
  DROP TABLE "posts_blocks_block_third" CASCADE;
  DROP TABLE "posts_array_with_i_ds" CASCADE;
  DROP TABLE "posts_array_with_i_ds_locales" CASCADE;
  DROP TABLE "posts_array_with_i_ds_localized" CASCADE;
  DROP TABLE "posts_blocks_block_first" CASCADE;
  DROP TABLE "posts" CASCADE;
  DROP TABLE "posts_locales" CASCADE;
  DROP TABLE "posts_numbers" CASCADE;
  DROP TABLE "posts_rels" CASCADE;
  DROP TABLE "error_on_unnamed_fields" CASCADE;
  DROP TABLE "default_values_array" CASCADE;
  DROP TABLE "default_values" CASCADE;
  DROP TABLE "relation_a" CASCADE;
  DROP TABLE "relation_b" CASCADE;
  DROP TABLE "pg_migrations_my_array_my_sub_array" CASCADE;
  DROP TABLE "pg_migrations_my_array_my_sub_array_locales" CASCADE;
  DROP TABLE "pg_migrations_my_array" CASCADE;
  DROP TABLE "pg_migrations_blocks_my_block" CASCADE;
  DROP TABLE "pg_migrations_blocks_my_block_locales" CASCADE;
  DROP TABLE "pg_migrations" CASCADE;
  DROP TABLE "pg_migrations_locales" CASCADE;
  DROP TABLE "_pg_migrations_v_version_my_array_my_sub_array" CASCADE;
  DROP TABLE "_pg_migrations_v_version_my_array_my_sub_array_locales" CASCADE;
  DROP TABLE "_pg_migrations_v_version_my_array" CASCADE;
  DROP TABLE "_pg_migrations_v_blocks_my_block" CASCADE;
  DROP TABLE "_pg_migrations_v_blocks_my_block_locales" CASCADE;
  DROP TABLE "_pg_migrations_v" CASCADE;
  DROP TABLE "_pg_migrations_v_locales" CASCADE;
  DROP TABLE "customs_customSelect" CASCADE;
  DROP TABLE "customArrays" CASCADE;
  DROP TABLE "customArrays_locales" CASCADE;
  DROP TABLE "customBlocks" CASCADE;
  DROP TABLE "customBlocks_locales" CASCADE;
  DROP TABLE "customs" CASCADE;
  DROP TABLE "customs_locales" CASCADE;
  DROP TABLE "customs_rels" CASCADE;
  DROP TABLE "__customs_v_version_customSelect_v" CASCADE;
  DROP TABLE "_customArrays_v" CASCADE;
  DROP TABLE "_customArrays_v_locales" CASCADE;
  DROP TABLE "_customBlocks_v" CASCADE;
  DROP TABLE "_customBlocks_v_locales" CASCADE;
  DROP TABLE "_customs_v" CASCADE;
  DROP TABLE "_customs_v_locales" CASCADE;
  DROP TABLE "_customs_v_rels" CASCADE;
  DROP TABLE "places" CASCADE;
  DROP TABLE "virtual_relations" CASCADE;
  DROP TABLE "virtual_relations_rels" CASCADE;
  DROP TABLE "_virtual_relations_v" CASCADE;
  DROP TABLE "_virtual_relations_v_rels" CASCADE;
  DROP TABLE "fields_persistance_blocks_block_with_virtual" CASCADE;
  DROP TABLE "fields_persistance" CASCADE;
  DROP TABLE "custom_ids" CASCADE;
  DROP TABLE "_custom_ids_v" CASCADE;
  DROP TABLE "fake_custom_ids" CASCADE;
  DROP TABLE "relationships_migration" CASCADE;
  DROP TABLE "relationships_migration_rels" CASCADE;
  DROP TABLE "_relationships_migration_v" CASCADE;
  DROP TABLE "_relationships_migration_v_rels" CASCADE;
  DROP TABLE "compound_indexes" CASCADE;
  DROP TABLE "short_nested_1" CASCADE;
  DROP TABLE "shortname" CASCADE;
  DROP TABLE "aliases" CASCADE;
  DROP TABLE "blocks_docs_blocks_cta" CASCADE;
  DROP TABLE "blocks_docs_blocks_cta_2" CASCADE;
  DROP TABLE "blocks_docs" CASCADE;
  DROP TABLE "unique_fields" CASCADE;
  DROP TABLE "select_has_many_roles" CASCADE;
  DROP TABLE "select_has_many_food" CASCADE;
  DROP TABLE "select_has_many" CASCADE;
  DROP TABLE "reserved_field_names_locales" CASCADE;
  DROP TABLE "reserved_field_names_numbers" CASCADE;
  DROP TABLE "reserved_field_names_texts" CASCADE;
  DROP TABLE "reserved_field_names_rels" CASCADE;
  DROP TABLE "reserved_field_names" CASCADE;
  DROP TABLE "reserved_field_name_clashes_localized_scores" CASCADE;
  DROP TABLE "reserved_field_name_clashes_numbers" CASCADE;
  DROP TABLE "reserved_field_name_clashes_numbers_field" CASCADE;
  DROP TABLE "reserved_field_name_clashes" CASCADE;
  DROP TABLE "_reserved_field_name_clashes_v_version_localized_scores" CASCADE;
  DROP TABLE "_reserved_field_name_clashes_v_version_numbers" CASCADE;
  DROP TABLE "_reserved_field_name_clashes_v_version_numbers_field" CASCADE;
  DROP TABLE "_reserved_field_name_clashes_v" CASCADE;
  DROP TABLE "_reserved_field_name_clashes_v_numbers" CASCADE;
  DROP TABLE "virtual_linked_tenants" CASCADE;
  DROP TABLE "virtual_linked_roles" CASCADE;
  DROP TABLE "virtual_linked_projects" CASCADE;
  DROP TABLE "payload_kv" CASCADE;
  DROP TABLE "users_sessions" CASCADE;
  DROP TABLE "users" CASCADE;
  DROP TABLE "payload_locked_documents" CASCADE;
  DROP TABLE "payload_locked_documents_rels" CASCADE;
  DROP TABLE "payload_preferences" CASCADE;
  DROP TABLE "payload_preferences_rels" CASCADE;
  DROP TABLE "payload_migrations" CASCADE;
  DROP TABLE "row_id_storage_global_items" CASCADE;
  DROP TABLE "row_id_storage_global_blocks_content" CASCADE;
  DROP TABLE "row_id_storage_global_numeric_items" CASCADE;
  DROP TABLE "row_id_storage_global" CASCADE;
  DROP TABLE "versioned_row_id_global_items" CASCADE;
  DROP TABLE "versioned_row_id_global_blocks_content" CASCADE;
  DROP TABLE "versioned_row_id_global_numeric_items" CASCADE;
  DROP TABLE "versioned_row_id_global" CASCADE;
  DROP TABLE "_versioned_row_id_global_v_version_items" CASCADE;
  DROP TABLE "_versioned_row_id_global_v_blocks_content" CASCADE;
  DROP TABLE "_versioned_row_id_global_v_version_numeric_items" CASCADE;
  DROP TABLE "_versioned_row_id_global_v" CASCADE;
  DROP TABLE "header_items_lvl4" CASCADE;
  DROP TABLE "header_items_lvl3" CASCADE;
  DROP TABLE "header_items_lvl2" CASCADE;
  DROP TABLE "header_items_lvl1" CASCADE;
  DROP TABLE "header" CASCADE;
  DROP TABLE "customGlobal" CASCADE;
  DROP TABLE "_customGlobal_v" CASCADE;
  DROP TABLE "global_2" CASCADE;
  DROP TABLE "global_3" CASCADE;
  DROP TABLE "virtual_relation_global" CASCADE;
  DROP TYPE "public"."_locales";
  DROP TYPE "public"."enum_categories_status";
  DROP TYPE "public"."enum__categories_v_version_status";
  DROP TYPE "public"."enum__categories_v_published_locale";
  DROP TYPE "public"."enum_draft_with_array_status";
  DROP TYPE "public"."enum__draft_with_array_v_version_status";
  DROP TYPE "public"."enum__draft_with_array_v_published_locale";
  DROP TYPE "public"."enum_categories_custom_id_status";
  DROP TYPE "public"."enum__categories_custom_id_v_version_status";
  DROP TYPE "public"."enum__categories_custom_id_v_published_locale";
  DROP TYPE "public"."enum_default_values_select";
  DROP TYPE "public"."selectEnum";
  DROP TYPE "public"."radioEnum";
  DROP TYPE "public"."enum_customs_status";
  DROP TYPE "public"."enum__customs_v_version_status";
  DROP TYPE "public"."enum__customs_v_published_locale";
  DROP TYPE "public"."enum_virtual_relations_status";
  DROP TYPE "public"."enum__virtual_relations_v_version_status";
  DROP TYPE "public"."enum__virtual_relations_v_published_locale";
  DROP TYPE "public"."enum_custom_ids_status";
  DROP TYPE "public"."enum__custom_ids_v_version_status";
  DROP TYPE "public"."enum__custom_ids_v_published_locale";
  DROP TYPE "public"."enum_select_has_many_roles";
  DROP TYPE "public"."enum_select_has_many_food";
  DROP TYPE "public"."enum_reserved_field_name_clashes_status";
  DROP TYPE "public"."enum__reserved_field_name_clashes_v_version_status";
  DROP TYPE "public"."enum__reserved_field_name_clashes_v_published_locale";`)
}
