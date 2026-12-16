import type { DefaultServerFunctionArgs } from 'payload'

export function isFirstUserFormStateRequest({
  id,
  collectionSlug,
  globalSlug,
  operation,
  req,
  schemaPath,
  widgetSlug,
}: DefaultServerFunctionArgs & Record<string, unknown>): boolean {
  const adminUserSlug = req.payload.config.admin.user
  const auth = req.payload.collections[adminUserSlug]?.config.auth
  const isNestedAdminSchema =
    typeof schemaPath === 'string' &&
    schemaPath.startsWith(`${adminUserSlug}.`) &&
    schemaPath.length > adminUserSlug.length + 1

  return Boolean(
    auth &&
    !auth.disableLocalStrategy &&
    collectionSlug === adminUserSlug &&
    id == null &&
    globalSlug == null &&
    widgetSlug == null &&
    (schemaPath === undefined || schemaPath === adminUserSlug || isNestedAdminSchema) &&
    (operation === 'create' || (operation === 'update' && isNestedAdminSchema)),
  )
}
