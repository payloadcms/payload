import type { Access, Config } from '../config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { describe, expect, it } from 'vitest'

import { addDefaultsToConfig, defaults } from '../config/defaults.js'
import { getJobStatsGlobal } from '../queues/config/global.js'
import { executeAccess } from './executeAccess.js'

const createRequest = (collection?: string): PayloadRequest =>
  ({
    payload: {
      config: {
        admin: {
          user: 'admins',
        },
      },
    },
    user: collection ? { collection } : undefined,
  }) as PayloadRequest

const expectAdminCollectionAccess = async (access: Access | undefined) => {
  expect(access).toBeDefined()
  expect(await access!({ req: createRequest('admins') } as never)).toBe(true)
  expect(await access!({ req: createRequest('customers') } as never)).toBe(false)
  expect(await access!({ req: createRequest() } as never)).toBe(false)
}

describe('admin panel user access consumers', () => {
  it('should scope job action defaults to the admin auth collection', async () => {
    const sanitizedConfig = addDefaultsToConfig({} as Config)

    for (const jobs of [defaults.jobs, sanitizedConfig.jobs]) {
      await expectAdminCollectionAccess(jobs?.access?.cancel)
      await expectAdminCollectionAccess(jobs?.access?.queue)
      await expectAdminCollectionAccess(jobs?.access?.run)
    }
  })

  it('should reserve job stats for the scheduler', async () => {
    const jobStats = getJobStatsGlobal({} as Config)

    for (const req of [createRequest('admins'), createRequest('customers'), createRequest()]) {
      for (const access of [jobStats.access?.read, jobStats.access?.update]) {
        expect(access).toBeDefined()
        await expect.soft(executeAccess({ req }, access!)).rejects.toMatchObject({ status: 403 })
      }
    }
  })
})
