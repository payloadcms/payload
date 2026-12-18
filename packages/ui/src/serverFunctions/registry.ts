import type { ServerFunction } from 'payload'

import { renderTabHandler } from '../elements/Nav/SidebarTabs/renderTabServerFn.js'
import { _internal_renderFieldHandler } from '../forms/fieldSchemasToFormState/serverFunctions/renderFieldServerFn.js'
import { buildFormStateHandler } from '../utilities/buildFormState.js'
import { buildTableStateHandler } from '../utilities/buildTableState.js'
import { copyDataFromLocaleHandler } from '../utilities/copyDataFromLocale.js'
import {
  getUpcomingScheduledPublishHandler,
  schedulePublishHandler,
} from '../utilities/schedulePublishHandler.js'
import { slugifyHandler } from '../utilities/slugify.js'
import { switchLanguageHandler } from '../utilities/switchLanguageHandler.js'
import { getDefaultLayoutHandler, renderWidgetHandler } from '../views/Dashboard/serverFunctions.js'
import { renderDocumentHandler } from '../views/Document/handleServerFunction.js'
import { renderDocumentSlotsHandler } from '../views/Document/renderDocumentSlots.js'
import { getJoinedHierarchyDocumentsHandler } from '../views/Hierarchy/getJoinedHierarchyDocuments.js'
import { getRelatedHierarchyDocumentsHandler } from '../views/Hierarchy/getRelatedHierarchyDocuments.js'
import { renderListHandler } from '../views/List/handleServerFunction.js'
import { getActivityWidgetDocsHandler } from '../widgets/Activity/utils/getActivityWidgetDocs.js'

/**
 * The complete, framework-agnostic set of Payload server functions.
 *
 * Every adapter (`@payloadcms/next`, `@payloadcms/tanstack-start`) dispatches
 * from this single registry via `createServerFunctionHandler`, so a handler
 * added here reaches every framework and the adapter lists can't drift.
 *
 * Handlers may return React elements alongside ordinary data. Each framework
 * adapter sends the complete result through its native React Flight transport.
 */
export const sharedServerFunctions: Record<string, ServerFunction<any, any>> = {
  'copy-data-from-locale': copyDataFromLocaleHandler,
  'form-state': buildFormStateHandler,
  'get-activity-widget-docs': getActivityWidgetDocsHandler,
  'get-default-layout': getDefaultLayoutHandler,
  'get-joined-hierarchy-documents': getJoinedHierarchyDocumentsHandler,
  'get-related-hierarchy-documents': getRelatedHierarchyDocumentsHandler,
  'get-upcoming-scheduled-publish': getUpcomingScheduledPublishHandler,
  'render-document': renderDocumentHandler,
  'render-document-slots': renderDocumentSlotsHandler,
  'render-field': _internal_renderFieldHandler,
  'render-list': renderListHandler,
  'render-tab': renderTabHandler,
  'render-widget': renderWidgetHandler,
  'schedule-publish': schedulePublishHandler,
  slugify: slugifyHandler,
  'switch-language': switchLanguageHandler,
  'table-state': buildTableStateHandler,
}
