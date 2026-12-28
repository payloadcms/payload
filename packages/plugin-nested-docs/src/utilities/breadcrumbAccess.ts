import type { PayloadRequest } from 'payload'

import { isolateObjectProperty } from 'payload'

type AccessArgs = {
  overrideAccess?: boolean
  req: PayloadRequest
}

export const canOverrideBreadcrumbAccess = ({ overrideAccess = false, req }: AccessArgs): boolean =>
  overrideAccess && !req.context?.nestedDocsEnforceReadAccess

// Maintenance writes retain their Local API privileges, but their hooks must use the
// initiating read permissions. Isolate the context from other operations on this request.
export const getMaintenanceRequest = ({ overrideAccess, req }: AccessArgs): PayloadRequest => {
  if (overrideAccess || req.context?.nestedDocsEnforceReadAccess) {
    return req
  }

  const maintenanceReq = isolateObjectProperty(req, 'context')
  maintenanceReq.context = { ...req.context, nestedDocsEnforceReadAccess: true }
  return maintenanceReq
}
