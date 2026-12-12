import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { test } from '../__helpers/int/vitest.js'

/** Keep integration files separate from other workers and a running Admin test server. */
export function isolateTestStorage() {
  test.beforeAll(async ({ payloadInstance }) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'payload-localized-media-'))
    const originals = new Map(
      Object.values(payloadInstance.collections)
        .filter(({ config }) => config.upload)
        .map(({ config }) => [config, config.upload.staticDir] as const),
    )
    for (const config of originals.keys()) {
      config.upload.staticDir = path.join(directory, config.slug)
    }
    return async () => {
      for (const [config, staticDir] of originals) {
        config.upload.staticDir = staticDir
      }
      await rm(directory, { force: true, recursive: true })
    }
  })
}
