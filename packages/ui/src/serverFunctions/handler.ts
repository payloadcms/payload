import type {
  AdminContext,
  createPayloadRequest,
  DefaultServerFunctionArgs,
  ImportMap,
  SanitizedConfig,
  ServerFunction,
  ServerFunctionHandler,
} from 'payload'

import { canAccessAdmin, UnauthorizedError } from 'payload'

import { isFirstUserFormStateRequest } from './isFirstUserFormStateRequest.js'
import { sharedServerFunctions } from './registry.js'

type InitAdminContextFn = (args: {
  configPromise: Promise<SanitizedConfig> | SanitizedConfig
  importMap: ImportMap
  overrides?: Omit<Parameters<typeof createPayloadRequest>[0], 'payload'>
  requestURL?: string
}) => Promise<AdminContext>

type CreateServerFunctionHandlerArgs = {
  /**
   * Framework-specific admin context creation. The adapter closes over its own
   * `ServerAdapter` / request source (Next.js: `initAdminContext` + `nextServerAdapter`;
   * TanStack Start: its `getRequest()`-based `initAdminContext`).
   */
  initAdminContext: InitAdminContextFn
  /**
   * Additional handlers registered alongside `sharedServerFunctions`. Reserved
   * for adapter-specific functions; today both adapters run the shared set only.
   */
  serverFunctions?: Record<string, ServerFunction<any, any>>
}

/**
 * Factory for the framework-agnostic `handleServerFunctions` entry point.
 *
 * All adapters dispatch from the shared registry (`sharedServerFunctions`) and
 * inject their own admin context. Each framework owns its native response transport.
 */
export const createServerFunctionHandler = ({
  initAdminContext,
  serverFunctions,
}: CreateServerFunctionHandlerArgs): ServerFunctionHandler => {
  const originalFormState = sharedServerFunctions['form-state']
  const baseServerFunctions: Record<string, ServerFunction<any, any>> = serverFunctions
    ? { ...sharedServerFunctions, ...serverFunctions }
    : sharedServerFunctions

  return async (args) => {
    const {
      name: fnKey,
      args: fnArgs,
      config: configPromise,
      importMap,
      locale: requestLocale,
      serverFunctions: extraServerFunctions,
    } = args

    const { cookies, locale, permissions, req, user } = await initAdminContext({
      configPromise,
      importMap,
      overrides: requestLocale !== undefined ? { locale: requestLocale } : undefined,
      requestURL: args.requestURL,
    })

    const augmentedArgs: DefaultServerFunctionArgs & Record<string, unknown> = {
      ...fnArgs,
      cookies,
      importMap,
      locale,
      permissions,
      req,
      user,
    }

    const customFn =
      extraServerFunctions && Object.hasOwn(extraServerFunctions, fnKey)
        ? extraServerFunctions[fnKey]
        : undefined

    const resolvedFn =
      customFn ||
      (Object.hasOwn(baseServerFunctions, fnKey) ? baseServerFunctions[fnKey] : undefined)

    if (typeof resolvedFn !== 'function') {
      throw new Error(`Unknown Server Function: ${fnKey}`)
    }

    if (!customFn) {
      // Reserve anonymous setup for Payload's original form-state handler.
      const isFirstUserSetupRequest =
        !req.user &&
        fnKey === 'form-state' &&
        resolvedFn === originalFormState &&
        isFirstUserFormStateRequest(augmentedArgs)

      if ((!req.user || !permissions.canAccessAdmin) && !isFirstUserSetupRequest) {
        throw new UnauthorizedError()
      }

      if (isFirstUserSetupRequest) {
        // Anonymous first-user requests still need the empty-admin-collection check.
        await canAccessAdmin({ req })
      }
    }

    return await resolvedFn(augmentedArgs)
  }
}
