import type { DefaultServerFunctionArgs, ServerFunctionHandler } from 'payload'

import { canAccessAdmin, UnauthorizedError } from 'payload'

import { initReq } from '../utilities/initReq.js'
import { isFirstUserFormStateRequest } from './isFirstUserFormStateRequest.js'
import { baseServerFunctions } from './registry.js'

const originalFormStateHandler = baseServerFunctions['form-state']

export const handleServerFunctions: ServerFunctionHandler = async (args) => {
  const {
    name: fnKey,
    args: fnArgs,
    config: configPromise,
    importMap,
    serverFunctions: extraServerFunctions,
  } = args

  const { cookies, locale, permissions, req, user } = await initReq({
    configPromise,
    importMap,
    key: 'RootLayout',
    overrides: typeof args.locale === 'string' ? { locale: args.locale } : undefined,
  })

  const augmentedArgs: DefaultServerFunctionArgs = {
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
    customFn || (Object.hasOwn(baseServerFunctions, fnKey) ? baseServerFunctions[fnKey] : undefined)

  if (typeof resolvedFn !== 'function') {
    throw new Error(`Unknown Server Function: ${fnKey}`)
  }

  if (!customFn) {
    const isFirstUserSetupRequest =
      !req.user &&
      fnKey === 'form-state' &&
      resolvedFn === originalFormStateHandler &&
      isFirstUserFormStateRequest({ args: fnArgs ?? {}, req })

    if ((!req.user || !permissions.canAccessAdmin) && !isFirstUserSetupRequest) {
      throw new UnauthorizedError()
    }

    if (isFirstUserSetupRequest) {
      await canAccessAdmin({ req })
    }
  }

  return resolvedFn(augmentedArgs)
}
