import type { ClientConfig } from '../config/client.js'
import type { SanitizedConfig } from '../config/types.js'
import type { PayloadRequest } from '../types/index.js'

/**
 * Returns the client config with its locales narrowed by `filterAvailableLocales` for this request.
 *
 * The given client config is left untouched: it is usually the cached one that every request in the
 * process shares, so writing one request's locales onto it would hand them to every other request.
 */
export async function applyLocaleFiltering({
  clientConfig,
  config,
  req,
}: {
  clientConfig: ClientConfig
  config: SanitizedConfig
  req: PayloadRequest
}): Promise<ClientConfig> {
  if (
    !clientConfig.localization ||
    !config.localization ||
    typeof config.localization.filterAvailableLocales !== 'function'
  ) {
    return clientConfig
  }

  const filteredLocales = (
    await config.localization.filterAvailableLocales({
      locales: config.localization.locales,
      req,
    })
  ).map(({ toString, ...rest }) => rest)

  return {
    ...clientConfig,
    localization: {
      ...clientConfig.localization,
      localeCodes: filteredLocales.map(({ code }) => code),
      locales: filteredLocales,
    },
  }
}
