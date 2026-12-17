import { createPayloadRequest, type SanitizedConfig } from 'payload'
import { formatAdminURL } from 'payload/shared'

/**
 * graphql-playground-html is not a dependency of @payloadcms/next. It is loaded only when the
 * GraphQL Playground is requested, so projects that never open it do not need to install it.
 * The package is archived upstream and no longer published.
 */
const playgroundModuleName = 'graphql-playground-html'

type PlaygroundModule = typeof import('graphql-playground-html')

export const GET = (config: Promise<SanitizedConfig>) => async (request: Request) => {
  const req = await createPayloadRequest({
    config,
    request,
  })

  if (
    (!req.payload.config.graphQL.disable &&
      !req.payload.config.graphQL.disablePlaygroundInProduction &&
      process.env.NODE_ENV === 'production') ||
    process.env.NODE_ENV !== 'production'
  ) {
    let renderPlaygroundPage: PlaygroundModule['renderPlaygroundPage']

    try {
      ;({ renderPlaygroundPage } = (await import(
        /* webpackIgnore: true */ /* turbopackIgnore: true */ playgroundModuleName
      )) as PlaygroundModule)
    } catch {
      return new Response(
        'GraphQL Playground is not available. Install graphql-playground-html in your project to use it.',
        {
          headers: {
            'Content-Type': 'text/plain',
          },
          status: 404,
        },
      )
    }

    const endpoint = formatAdminURL({
      apiRoute: req.payload.config.routes.api,
      path: req.payload.config.routes.graphQL as `/${string}`,
    })

    return new Response(
      renderPlaygroundPage({
        endpoint,
        settings: {
          'request.credentials': 'include',
        },
      }),
      {
        headers: {
          'Content-Type': 'text/html',
        },
        status: 200,
      },
    )
  } else {
    return new Response('Route Not Found', { status: 404 })
  }
}
