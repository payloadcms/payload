import type { ServerFunction } from 'payload'

import { getHierarchyDeletionPreviewHandler } from '../elements/HierarchyDeletionWarning/getPreview.server.js'
import { renderHierarchyDeletionIcons } from '../elements/HierarchyDeletionWarning/renderIcons.server.js'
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
  'get-hierarchy-deletion-preview': getHierarchyDeletionPreviewHandler,
  'get-upcoming-scheduled-publish': getUpcomingScheduledPublishHandler,
  'render-document': renderDocumentHandler,
  'render-document-slots': renderDocumentSlotsHandler,
  'render-field': _internal_renderFieldHandler,
  'render-hierarchy-deletion-icons': renderHierarchyDeletionIcons,
  'render-list': renderListHandler,
  'render-tab': renderTabHandler,
  'render-widget': renderWidgetHandler,
  'schedule-publish': schedulePublishHandler,
  slugify: slugifyHandler,
  'switch-language': switchLanguageHandler,
  'table-state': buildTableStateHandler,
}
