/**
 * Modules exported here are not part of the public API and are subject to change without notice and without a major version bump.
 */

export {
  type AdminContextCache,
  initAdminContext,
  type InitAdminContextArgs,
  type PartialAdminContext,
} from '../admin/initAdminContext.js'
export { applyUserReadAccess } from '../auth/applyUserReadAccess.js'
export { createCLI } from '../cli/index.js'
export { getCommandInput } from '../cli/runtime/getCommandInput.js'
export { createSchemaBuildContext } from '../database/createSchemaBuildContext.js'
export type { SchemaBuildContext } from '../database/createSchemaBuildContext.js'
export { getNestedRelationshipReadConstraint } from '../database/nestedRelationshipReadConstraint.js'
export {
  getHierarchyDeletionPreview,
  getHierarchyDeletionPreviews,
  type HierarchyDeletionPreviewItem,
  type HierarchyDeletionPreviewMode,
  type HierarchyDeletionPreviewModes,
  type HierarchyDeletionPreviewRequest,
  type HierarchyDeletionPreviewRequestsByMode,
  type HierarchyDeletionPreviewSelection,
} from '../hierarchy/getHierarchyDeletionPreview.js'
export { getLLMInstructions } from '../llm-instructions/getInstructions.js'
export { assertClientUploadAccess } from '../uploads/assertClientUploadAccess.js'
export { assertClientUploadAllowed } from '../uploads/assertClientUploadAllowed.js'
export { assertUploadInstructionsAccess } from '../uploads/assertUploadInstructionsAccess.js'
export {
  createClientUploadReceipt,
  resignClientUploadReceipt,
  verifyClientUploadReceipt,
} from '../uploads/clientUploadReceipt.js'
export { downloadFileToBuffer } from '../uploads/downloadFileToBuffer.js'
export { retrieveFileResponse } from '../uploads/endpoints/getFile.js'
export { getUploadInstructions } from '../uploads/endpoints/uploadInstructions.js'
export { fileSelectionParams } from '../uploads/fileSelectionParams.js'
export { getFileFromUploadInstructions } from '../uploads/getFileFromUploadInstructions.js'
export { isXmlMimeType } from '../uploads/getFileTypeIdentity.js'
export { getRangeRequestInfo } from '../uploads/getRangeRequestInfo.js'
export { getSafeFileName, incrementName } from '../uploads/getSafeFilename.js'
export { getVariantOwners } from '../uploads/getVariantOwners.js'
export { isOriginalFileRequest } from '../uploads/isOriginalFileRequest.js'
export { isRequestTimeFile } from '../uploads/isRequestTimeFile.js'
export { parseRangeHeader } from '../uploads/parseRangeHeader.js'
export { externalURLInputSchema, resolveURLUploadInput } from '../uploads/resolveURLUploadInput.js'
export type { ExternalURLInput } from '../uploads/resolveURLUploadInput.js'
export { planSegments } from '../uploads/sessions/planSegments.js'
export { uploadSessionsCollectionSlug } from '../uploads/sessions/slug.js'
export {
  getStagedPartNumber,
  getStagedPartPath,
  getStagedPartsPrefix,
  getUploadStagingPath,
  mapWithConcurrency,
  toReservedObject,
  UPLOAD_STAGING_PREFIX,
  withPermanentStorageErrors,
} from '../uploads/sessions/storageHelpers.js'
export { createFileSource } from '../uploads/transformers/createFileSource.js'
export { getSourceFileResponse } from '../uploads/transformers/getSourceFileResponse.js'
export {
  buildFilenameWhere,
  getRequestedFile,
  resolveUploadDocument,
} from '../uploads/transformers/resolveUploadDocument.js'
export type { ResolvedUploadDocument } from '../uploads/transformers/resolveUploadDocument.js'
export {
  getFileSourceFile,
  getUploadFilePath,
  setUploadFilePath,
} from '../uploads/transformers/uploadFilePath.js'
export { canBuildAtRequest } from '../uploads/transformState/planUpload.js'
export { uploadContentSecurityPolicy } from '../uploads/uploadContentSecurityPolicy.js'
export {
  batchProcessing,
  type BatchProcessingOptions,
  type BatchProcessorResult,
} from '../utilities/batchProcessing.js'
export { getEntityPermissions } from '../utilities/getEntityPermissions/getEntityPermissions.js'
export { httpStatus } from '../utilities/httpStatus.js'
export { isURLAllowed } from '../utilities/isURLAllowed.js'
export { sanitizePermissions } from '../utilities/sanitizePermissions.js'
export { sendTelemetryEvent } from '../utilities/telemetry/index.js'
