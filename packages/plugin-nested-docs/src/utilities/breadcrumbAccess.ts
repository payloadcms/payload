import type { PayloadRequest } from 'payload'

import { isolateObjectProperty } from 'payload'

type Args = { overrideAccess?: boolean; req: PayloadRequest }

export const canOverrideBreadcrumbAccess = ({ overrideAccess, req }: Args): boolean =>
  overrideAccess === true && req.context.nestedDocsEnforceReadAccess !== true

// Maintenance writes may bypass write access. Retain the initiating read mode
// for their breadcrumb hooks without changing the outer request's context.
export const getRefreshRequest = ({ overrideAccess, req }: Args): PayloadRequest => {
  if (canOverrideBreadcrumbAccess({ overrideAccess, req })) {
    return req
  }
  const refreshReq = isolateObjectProperty(req, 'context')
  refreshReq.context = { ...req.context, nestedDocsEnforceReadAccess: true }
  return refreshReq
}
