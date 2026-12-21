import type { PayloadRequest } from 'payload'

export function isFirstUserFormStateRequest({
  args,
  req,
}: {
  args: Record<string, unknown>
  req: PayloadRequest
}): boolean {
  const adminUserSlug = req.payload.config.admin.user
  const auth = req.payload.collections[adminUserSlug]?.config.auth
  const { id, collectionSlug, globalSlug, operation, schemaPath, widgetSlug } = args
  const isNestedSchema =
    typeof schemaPath === 'string' &&
    schemaPath.startsWith(`${adminUserSlug}.`) &&
    schemaPath.length > adminUserSlug.length + 1

  return (
    !req.user &&
    Boolean(auth) &&
    !auth.disableLocalStrategy &&
    collectionSlug === adminUserSlug &&
    id == null &&
    globalSlug == null &&
    widgetSlug == null &&
    (schemaPath === undefined || schemaPath === adminUserSlug || isNestedSchema) &&
    (operation === 'create' || (isNestedSchema && operation === 'update'))
  )
}
