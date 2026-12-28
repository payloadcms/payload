import type { Transform } from './types.js'

import { addOverrideAccessTrue } from './transforms/add-override-access-true/index.js'
import { exampleNoop } from './transforms/example-noop/index.js'
import { globalsComponentsEdit } from './transforms/globals-components-edit/index.js'
import { migrateAdminContextProperties } from './transforms/migrate-admin-context-properties/index.js'
import { migrateAfterOperationRead } from './transforms/migrate-after-operation-read/index.js'
import { migrateAliasedExports } from './transforms/migrate-aliased-exports/index.js'
import { migrateAuthorshipDefault } from './transforms/migrate-authorship-default/index.js'
import { migrateAzureChunkLargeFiles } from './transforms/migrate-azure-chunk-large-files/index.js'
import { migrateBlockReferencesToBlocks } from './transforms/migrate-block-references-to-blocks/index.js'
import { migrateBuildScript } from './transforms/migrate-build-script/index.js'
import { migrateDbTypesSubpath } from './transforms/migrate-db-types-subpath/index.js'
import { migrateDisabledFields } from './transforms/migrate-disabled-fields/index.js'
import { migrateDisplayedFieldValueArgs } from './transforms/migrate-displayed-field-value-args/index.js'
import { migrateDocumentTitleContext } from './transforms/migrate-document-title-context/index.js'
import { migrateFieldComponentTypes } from './transforms/migrate-field-component-types/index.js'
import { migrateForceSelect } from './transforms/migrate-force-select/index.js'
import { migrateHideAPIURL } from './transforms/migrate-hide-api-url/index.js'
import { migrateImportExportHooks } from './transforms/migrate-import-export-hooks/index.js'
import { migrateListViewSelectAPI } from './transforms/migrate-list-view-select-api/index.js'
import { migrateNextGenerateViewportExport } from './transforms/migrate-next-generate-viewport-export/index.js'
import { migrateNextSubpathExports } from './transforms/migrate-next-subpath-exports/index.js'
import { migratePayloadRequestCreation } from './transforms/migrate-payload-request-creation/index.js'
import { migratePreviewURLArgs } from './transforms/migrate-preview-url-args/index.js'
import { migrateSharpToTransformer } from './transforms/migrate-sharp-to-transformer/index.js'
import { migrateSlugField } from './transforms/migrate-slug-field/index.js'
import { migrateStorageAdaptersToConfig } from './transforms/migrate-storage-adapters-to-config/index.js'
import { migrateVersionsDefault } from './transforms/migrate-versions-default/index.js'
import { removeDefaultLocalePublishOption } from './transforms/remove-default-locale-publish-option/index.js'
import { removeGroupByTrue } from './transforms/remove-group-by-true/index.js'
import { removeLexicalInternalDocToHref } from './transforms/remove-lexical-internal-doc-to-href/index.js'
import { removeLocalizeStatusConfig } from './transforms/remove-localize-status-config/index.js'
import { removeNestedDocsGenerateURL } from './transforms/remove-nested-docs-generate-url/index.js'
import { removePublishSpecificLocale } from './transforms/remove-publish-specific-locale/index.js'
import { removeSEOGenerateURL } from './transforms/remove-seo-generate-url/index.js'
import { removeSEOHasGenerateFn } from './transforms/remove-seo-has-generate-fn/index.js'
import { removeStorageAlwaysInsertFields } from './transforms/remove-storage-always-insert-fields/index.js'
import { removeVersionsTrue } from './transforms/remove-versions-true/index.js'
import { renameDiffValueProps } from './transforms/rename-diff-value-props/index.js'
import { renameExperimentalTableFeature } from './transforms/rename-experimental-table-feature/index.js'
import { renameStorageAdaptersToStorage } from './transforms/rename-storage-adapters-to-storage/index.js'
import { renameTypescriptSchemaToJsonSchema } from './transforms/rename-typescript-schema-to-json-schema/index.js'

export const transforms: Transform[] = [
  exampleNoop,
  addOverrideAccessTrue,
  migrateAfterOperationRead,
  migrateHideAPIURL,
  globalsComponentsEdit,
  migrateListViewSelectAPI,
  migrateDisabledFields,
  migrateDisplayedFieldValueArgs,
  migrateForceSelect,
  migrateFieldComponentTypes,
  renameDiffValueProps,
  migrateAliasedExports,
  migratePayloadRequestCreation,
  migrateAdminContextProperties,
  migrateBlockReferencesToBlocks,
  migrateBuildScript,
  migrateDocumentTitleContext,
  migrateSharpToTransformer,
  migrateStorageAdaptersToConfig,
  migrateAzureChunkLargeFiles,
  renameStorageAdaptersToStorage,
  migrateImportExportHooks,
  migrateDbTypesSubpath,
  migrateNextGenerateViewportExport,
  migrateNextSubpathExports,
  migrateSlugField,
  migrateVersionsDefault,
  migrateAuthorshipDefault,
  removeDefaultLocalePublishOption,
  removeGroupByTrue,
  removeLocalizeStatusConfig,
  removeVersionsTrue,
  removePublishSpecificLocale,
  removeStorageAlwaysInsertFields,
  removeLexicalInternalDocToHref,
  removeSEOGenerateURL,
  removeSEOHasGenerateFn,
  migratePreviewURLArgs,
  removeNestedDocsGenerateURL,
  renameTypescriptSchemaToJsonSchema,
  renameExperimentalTableFeature,
]
