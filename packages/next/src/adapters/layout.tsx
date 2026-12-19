// eslint-disable-next-line payload/no-imports-from-self -- Resolve the development font entry through package conditions.
import { fonts } from '@payloadcms/next/internal/fonts'
import { RootLayout as UIRootLayout } from '@payloadcms/ui/layouts'
import React from 'react'

import { initAdminContext } from '../utilities/initAdminContext.js'
import { NextRouterAdapter } from './router.js'
// CSS import lives here (not in `@payloadcms/ui`) so the esbuild bundle that produces
// `@payloadcms/next/css` (`dist/prod/styles.css`) can follow the CSS chain. esbuild
// treats `@payloadcms/ui` as external; any CSS import inside that package is invisible
// to it, so the import must be reachable from within `packages/next/src/`.
import '@payloadcms/ui/css/app.css'

const nextDependencyChecks = {
  dependencyVersions: {
    next: {
      required: false,
      version: '>=15.0.0',
    },
  },
}

export { metadata } from '@payloadcms/ui/layouts'

type Props = Omit<
  React.ComponentProps<typeof UIRootLayout>,
  'additionalDependencyChecks' | 'fonts' | 'initAdminContext' | 'RouterAdapter'
>

export const RootLayout = (props: Props) => (
  <UIRootLayout
    {...props}
    additionalDependencyChecks={nextDependencyChecks}
    fonts={fonts}
    initAdminContext={initAdminContext}
    RouterAdapter={NextRouterAdapter}
  />
)
