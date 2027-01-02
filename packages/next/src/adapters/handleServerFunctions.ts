import { createServerFunctionHandler } from '@payloadcms/ui/serverFunctions'

import { initAdminContext } from '../utilities/initAdminContext.js'

export const handleServerFunctions = createServerFunctionHandler({
  initAdminContext: ({ configPromise, importMap, overrides, requestURL }) =>
    initAdminContext({ configPromise, importMap, key: 'RootLayout', overrides, requestURL }),
})
