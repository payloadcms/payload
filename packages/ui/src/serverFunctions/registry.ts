import type { ServerFunction } from 'payload'

import { renderTabHandler } from '../elements/Nav/SidebarTabs/renderTabServerFn.js'
import { _internal_renderFieldHandler } from '../forms/fieldSchemasToFormState/serverFunctions/renderFieldServerFn.js'
import { buildFormStateHandler } from '../utilities/buildFormState.js'
import { buildTableStateHandler } from '../utilities/buildTableState.js'
import { copyDataFromLocaleHandler } from '../utilities/copyDataFromLocale.js'
import {
  getBranchMergeSummaryHandler,
  getUpcomingBranchMergesHandler,
  scheduleMergeHandler,
} from '../utilities/scheduleMergeHandler.js'
import {
  getUpcomingScheduledPublishHandler,
  schedulePublishHandler,
} from '../utilities/schedulePublishHandler.js'
import { slugifyHandler } from '../utilities/slugify.js'
import { switchLanguageHandler } from '../utilities/switchLanguageHandler.js'
import { renderBranchDiffHandler } from '../views/Branch/renderBranchDiff.js'
import { renderMergeDiffHandler } from '../views/Branch/renderMergeDiff.js'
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
  'get-branch-merge-summary': getBranchMergeSummaryHandler,
  'get-default-layout': getDefaultLayoutHandler,
  'get-upcoming-branch-merges': getUpcomingBranchMergesHandler,
  'get-upcoming-scheduled-publish': getUpcomingScheduledPublishHandler,
  'render-branch-diff': renderBranchDiffHandler,
  'render-document': renderDocumentHandler,
  'render-document-slots': renderDocumentSlotsHandler,
  'render-field': _internal_renderFieldHandler,
  'render-list': renderListHandler,
  'render-merge-diff': renderMergeDiffHandler,
  'render-tab': renderTabHandler,
  'render-widget': renderWidgetHandler,
  'schedule-merge': scheduleMergeHandler,
  'schedule-publish': schedulePublishHandler,
  slugify: slugifyHandler,
  'switch-language': switchLanguageHandler,
  'table-state': buildTableStateHandler,
}
