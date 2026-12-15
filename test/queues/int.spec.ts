import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Where } from 'payload'
import type { Pool } from 'pg'

import path from 'path'
import {
  _internal_jobSystemGlobals,
  _internal_resetJobSystemGlobals,
  createLocalReq,
  Forbidden,
  type JobTaskStatus,
  type Payload,
  type TypedUser,
} from 'payload'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'

import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { isMongoose } from '../__helpers/shared/isMongoose.js'
import { devUser } from '../credentials.js'
import { clearAndSeedEverything } from './seed.js'
import { waitUntilAutorunIsDone } from './utilities.js'

const { email, password } = devUser
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('Queues - Payload', () => {
  let payload: Payload
  let restClient: NextRESTClient
  let token: string
  let user: TypedUser

  beforeAll(async () => {
    process.env.SEED_IN_CONFIG_ONINIT = 'false' // Makes it so the payload config onInit seed is not run. Otherwise, the seed would be run unnecessarily twice for the initial test run - once for beforeEach and once for onInit
    ;({ payload, restClient } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    // Ensure no new crons are scheduled
    _internal_jobSystemGlobals.shouldAutoRun = false
    _internal_jobSystemGlobals.shouldAutoSchedule = false
    // Wait 3 seconds to ensure all currently-running crons are done. If we shut down the db while a function is running, it can cause issues
    // Cron function runs may persist after a test has finished
    await wait(3000)
    // Now we can destroy the payload instance
    await payload.destroy()
    _internal_resetJobSystemGlobals()
  })

  afterEach(() => {
    _internal_resetJobSystemGlobals()
  })

  beforeEach(async () => {
    // Set autorun to false during seed process to ensure no crons are scheduled, which may affect the tests
    _internal_jobSystemGlobals.shouldAutoRun = false
    _internal_jobSystemGlobals.shouldAutoSchedule = false
    await clearAndSeedEverything(payload)
    const data = await restClient
      .POST('/users/login', {
        body: JSON.stringify({
          email,
          password,
        }),
      })
      .then((res) => res.json())

    if (data.token) {
      token = data.token
    }
    user = data.user
    payload.config.jobs.deleteJobOnComplete = true
    _internal_jobSystemGlobals.shouldAutoRun = true
    _internal_jobSystemGlobals.shouldAutoSchedule = true
  })

  describe('access control', () => {
    it('should deny raw job creation when access control is enabled', async () => {
      const req = await createLocalReq({ user }, payload)

      await expect(
        payload.create({
          collection: 'payload-jobs',
          data: {
            input: {
              message: 'raw job',
            },
            taskSlug: 'CreateSimple',
          },
          overrideAccess: false,
          req,
        }),
      ).rejects.toThrow()
    })

    it('should deny raw job reads when access control is enabled', async () => {
      const req = await createLocalReq({ user }, payload)
      const job = await payload.jobs.queue({
        input: {
          message: 'protected job',
        },
        task: 'CreateSimple',
      })

      await expect(
        payload.findByID({
          id: job.id,
          collection: 'payload-jobs',
          overrideAccess: false,
          req,
        }),
      ).rejects.toThrow()
    })

    it('should deny raw job updates when access control is enabled', async () => {
      const req = await createLocalReq({ user }, payload)
      const job = await payload.jobs.queue({
        input: {
          message: 'protected job',
        },
        task: 'CreateSimple',
      })

      await expect(
        payload.update({
          id: job.id,
          collection: 'payload-jobs',
          data: {
            input: {
              message: 'attacker update',
            },
          },
          overrideAccess: false,
          req,
        }),
      ).rejects.toThrow()

      const unchangedJob = await payload.findByID({
        id: job.id,
        collection: 'payload-jobs',
      })

      expect(unchangedJob.input).toEqual({ message: 'protected job' })
    })

    it('should deny raw job deletion when access control is enabled', async () => {
      const req = await createLocalReq({ user }, payload)
      const job = await payload.jobs.queue({
        input: {
          message: 'protected job',
        },
        task: 'CreateSimple',
      })

      await expect(
        payload.delete({
          id: job.id,
          collection: 'payload-jobs',
          overrideAccess: false,
          req,
        }),
      ).rejects.toThrow()

      const unchangedJob = await payload.findByID({
        id: job.id,
        collection: 'payload-jobs',
      })

      expect(unchangedJob.id).toBe(job.id)
    })

    it('will run access control on jobs runner run endpoint', async () => {
      const response = await restClient.GET('/payload-jobs/run?silent=true', {
        headers: {
          // Authorization: `JWT ${token}`,
        },
      }) // Needs to be a rest call to test auth
      expect(response.status).toBe(401)
    })
    it('will return 200 from jobs runner', async () => {
      const response = await restClient.GET('/payload-jobs/run?silent=true', {
        headers: {
          Authorization: `JWT ${token}`,
        },
      }) // Needs to be a rest call to test auth

      expect(response.status).toBe(200)
    })

    it('will accept cookie auth on jobs runner from a same-origin request', async () => {
      const response = await restClient.GET('/payload-jobs/run?silent=true', {
        headers: {
          Cookie: `payload-token=${token}`,
          'Sec-Fetch-Site': 'same-origin',
        },
      })

      expect(response.status).toBe(200)
    })

    it.each(['/payload-jobs/run?silent=true', '/payload-jobs/handle-schedules'])(
      'will reject cookie auth on %s from a cross-site navigation',
      async (path) => {
        const response = await restClient.GET(path, {
          headers: {
            Cookie: `payload-token=${token}`,
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'cross-site',
          },
        })

        expect(response.status).toBe(401)
      },
    )

    it('will fail access control on local api .queue when passing overrideAccess: false', async () => {
      await expect(
        payload.jobs.queue({
          task: 'CreateSimple',
          input: {
            message: 'from single task',
          },
          overrideAccess: false,
        }),
      ).rejects.toThrow(Forbidden)
    })

    it('will pass access control on local api .queue when passing overrideAccess: false', async () => {
      const req = await createLocalReq({ user }, payload)
      const result = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: false,
        req,
      })

      expect(result).toBeDefined()
      expect(result.input.message).toBe('from single task')
    })

    it('will fail access control on local api .run when passing overrideAccess: false', async () => {
      await expect(
        payload.jobs.run({
          overrideAccess: false,
        }),
      ).rejects.toThrow(Forbidden)
    })

    it('will pass access control on local api .run when passing overrideAccess: false', async () => {
      const req = await createLocalReq({ user }, payload)
      const result = await payload.jobs.run({
        overrideAccess: false,
        req,
      })

      expect(result).toBeDefined()
    })

    it('will fail access control on local api .runByID when passing overrideAccess: false', async () => {
      await expect(
        payload.jobs.runByID({
          id: '1',
          overrideAccess: false,
        }),
      ).rejects.toThrow(Forbidden)
    })

    it('will pass access control on local api .runByID when passing overrideAccess: false', async () => {
      const req = await createLocalReq({ user }, payload)

      // Queue a job first so we have a valid ID
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })

      const result = await payload.jobs.runByID({
        id: job.id,
        overrideAccess: false,
        req,
        silent: true,
      })

      expect(result).toBeDefined()
    })

    it('will fail access control on local api .cancel when passing overrideAccess: false', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })

      await expect(
        payload.jobs.cancel({
          where: {
            id: {
              equals: job.id,
            },
          },
          overrideAccess: false,
        }),
      ).rejects.toThrow(Forbidden)

      // Verify the job was NOT cancelled
      const jobAfterCancel = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
      })

      expect(jobAfterCancel.hasError).toBe(false)
      // @ts-expect-error error is not typed
      expect(jobAfterCancel.error?.cancelled).toBeUndefined()
    })

    it('will pass access control on local api .cancel when passing overrideAccess: false', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      const req = await createLocalReq({ user }, payload)

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })

      await payload.jobs.cancel({
        where: {
          id: {
            equals: job.id,
          },
        },
        overrideAccess: false,
        req,
      })

      // Verify the job was cancelled
      const jobAfterCancel = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
      })

      expect(jobAfterCancel.hasError).toBe(true)
      // @ts-expect-error error is not typed
      expect(jobAfterCancel.error?.cancelled).toBe(true)
    })

    it('will fail access control on local api .cancelByID when passing overrideAccess: false', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })

      await expect(
        payload.jobs.cancelByID({
          id: job.id,
          overrideAccess: false,
        }),
      ).rejects.toThrow(Forbidden)

      // Verify the job was NOT cancelled
      const jobAfterCancel = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
      })

      expect(jobAfterCancel.hasError).toBe(false)
      // @ts-expect-error error is not typed
      expect(jobAfterCancel.error?.cancelled).toBeUndefined()
    })

    it('will pass access control on local api .cancelByID when passing overrideAccess: false', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      const req = await createLocalReq({ user }, payload)

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })

      await payload.jobs.cancelByID({
        id: job.id,
        overrideAccess: false,
        req,
      })

      // Verify the job was cancelled
      const jobAfterCancel = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
      })

      expect(jobAfterCancel.hasError).toBe(true)
      // @ts-expect-error error is not typed
      expect(jobAfterCancel.error?.cancelled).toBe(true)
    })
  })

  // There used to be a bug in payload where updating the job threw the following error - only in
  // postgres:
  // QueryError: The following path cannot be queried: document.relationTo
  // This test is to ensure that the bug is fixed
  it('can create and update new jobs', async () => {
    const job = await payload.create({
      collection: 'payload-jobs',
      data: {
        input: {
          message: '1',
        },
      },
    })
    // @ts-expect-error
    expect(job.input.message).toBe('1')

    const updatedJob = await payload.update({
      collection: 'payload-jobs',
      id: job.id,
      data: {
        input: {
          message: '2',
        },
      },
    })
    // @ts-expect-error
    expect(updatedJob.input.message).toBe('2')
  })

  it('can create new jobs', async () => {
    const newPost = await payload.create({
      collection: 'posts',
      data: {
        title: 'my post',
      },
    })

    const retrievedPost = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
    })

    expect(retrievedPost.jobStep1Ran).toBeFalsy()
    expect(retrievedPost.jobStep2Ran).toBeFalsy()

    await payload.jobs.run({ silent: true })

    const postAfterJobs = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
    })

    expect(postAfterJobs.jobStep1Ran).toBe('hello')
    expect(postAfterJobs.jobStep2Ran).toBe('hellohellohellohello')
  })

  it('can create new JSON-workflow jobs', async () => {
    const newPost = await payload.create({
      collection: 'posts',
      data: {
        title: 'my post',
      },
      context: {
        useJSONWorkflow: true,
      },
    })

    const retrievedPost = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
    })

    expect(retrievedPost.jobStep1Ran).toBeFalsy()
    expect(retrievedPost.jobStep2Ran).toBeFalsy()

    await payload.jobs.run({ silent: true })

    const postAfterJobs = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
    })

    expect(postAfterJobs.jobStep1Ran).toBe('hello')
    expect(postAfterJobs.jobStep2Ran).toBe('hellohellohellohello')
  })

  it('ensure job retrying works', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'retriesTest',
      queue: 'default',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(3)
  })

  it('ensure workflow-level retries are respected', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'retriesWorkflowLevelTest',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(2)
  })

  it('ensure workflows dont limit retries if no retries property is set', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowNoRetriesSet',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(3)
  })

  it('ensure workflows dont retry if retries set to 0, even if individual tasks have retries > 0 set', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowRetries0',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(0)
  })

  it('ensure workflows dont retry if neither workflows nor tasks have retries set', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowAndTasksRetriesUndefined',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(0)
  })

  it('ensure workflows retry if workflows have retries set and tasks do not have retries set, due to tasks inheriting workflow retries', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowRetries2TasksRetriesUndefined',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(2)
  })

  it('ensure workflows do not retry if workflows have retries set and tasks have retries set to 0', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowRetries2TasksRetries0',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(0)
  })

  // Task rollbacks are not supported in the current version of Payload. This test will be re-enabled when task rollbacks are supported once we figure out the transaction issues
  it.skip('ensure failed tasks are rolled back via transactions', async () => {
    const job = await payload.jobs.queue({
      workflow: 'retriesRollbackTest',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1) // Failure happens after task creates a simple document, but still within the task => any document creation should be rolled back

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(4)
  })

  describe.each([
    { depth: 0, label: 'without hooks', runHooks: false },
    { depth: 0, label: 'with runHooks enabled', runHooks: true },
    { depth: 1, label: 'with nonzero depth', runHooks: false },
  ])('multiple workers on the same queue ($label)', ({ depth, runHooks }) => {
    const queue = 'multi-worker'
    let originalDepth: number | undefined
    let originalRunHooks: boolean | undefined

    beforeEach(() => {
      _internal_jobSystemGlobals.shouldAutoRun = false
      originalDepth = payload.config.jobs.depth
      originalRunHooks = payload.config.jobs.runHooks
      payload.config.jobs.depth = depth
      payload.config.jobs.runHooks = runHooks
    })

    afterEach(async () => {
      payload.config.jobs.depth = originalDepth
      payload.config.jobs.runHooks = originalRunHooks
      await payload.db.deleteMany({
        collection: 'payload-jobs',
        where: { queue: { equals: queue } },
      })
      await payload.delete({ collection: 'simple', where: { id: { exists: true } } })
    })

    const queueJobs = async ({ count, message }: { count: number; message: string }) => {
      const jobs = []

      for (let i = 0; i < count; i++) {
        jobs.push(
          await payload.jobs.queue({
            input: { message: `${message} ${i}` },
            queue,
            task: 'CreateSimple',
          }),
        )
      }

      return jobs
    }

    const countSimplesByMessage = async ({ message }: { message: string }) => {
      const { docs } = await payload.find({
        collection: 'simple',
        limit: 0,
        where: { title: { like: message } },
      })

      const counts: Record<string, number> = {}

      for (const doc of docs) {
        counts[doc.title] = (counts[doc.title] ?? 0) + 1
      }

      return counts
    }

    it('should run every job of a batch claimed by a single runner with the default limit', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      const message = 'single runner batch'
      const jobs = await queueJobs({ count: 3, message })

      const result = await payload.jobs.run({ queue, silent: true })

      expect(Object.keys(result.jobStatus ?? {})).toHaveLength(jobs.length)

      const counts = await countSimplesByMessage({ message })

      expect(Object.values(counts)).toEqual([1, 1, 1])

      const { docs: jobsAfterRun } = await payload.find({
        collection: 'payload-jobs',
        limit: 0,
        where: { queue: { equals: queue } },
      })

      expect(jobsAfterRun).toHaveLength(jobs.length)

      for (const job of jobsAfterRun) {
        expect(job.processing).toBe(false)
        expect(job.completedAt).toBeTruthy()
      }
    })

    it('should run a job only once when multiple workers poll the same queue with limit 1', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      const message = 'limit 1 workers'
      const [job] = await queueJobs({ count: 1, message })

      const results = await Promise.all(
        Array.from({ length: 10 }, () => payload.jobs.run({ limit: 1, queue, silent: true })),
      )

      const counts = await countSimplesByMessage({ message })

      expect(Object.values(counts)).toEqual([1])

      const workersThatRanTheJob = results.filter((result) => result.jobStatus?.[job!.id])

      expect(workersThatRanTheJob).toHaveLength(1)
    })

    it('should run each job only once when multiple workers claim batches from the same queue', async () => {
      payload.config.jobs.deleteJobOnComplete = true
      const message = 'batch workers'
      const jobs = await queueJobs({ count: 6, message })

      const results = await Promise.all(
        Array.from({ length: 5 }, () => payload.jobs.run({ queue, silent: true })),
      )

      const counts = await countSimplesByMessage({ message })

      expect(Object.keys(counts)).toHaveLength(jobs.length)
      expect(Object.values(counts).every((count) => count === 1)).toBe(true)

      const timesEachJobRan = jobs.map(
        (job) => results.filter((result) => result.jobStatus?.[job.id]).length,
      )

      expect(timesEachJobRan).toEqual(jobs.map(() => 1))

      // With deleteJobOnComplete, every job is cleaned up once it completes
      const remainingJobs = await payload.count({
        collection: 'payload-jobs',
        where: { queue: { equals: queue } },
      })

      expect(remainingJobs.totalDocs).toBe(0)
    })

    it('should run a job only once when multiple workers run the same job by ID', async () => {
      payload.config.jobs.deleteJobOnComplete = true
      const message = 'run by ID workers'
      const [job] = await queueJobs({ count: 1, message })

      const results = await Promise.all(
        Array.from({ length: 10 }, () => payload.jobs.runByID({ id: job!.id, silent: true })),
      )

      const counts = await countSimplesByMessage({ message })

      expect(Object.values(counts)).toEqual([1])

      const workersThatRanTheJob = results.filter((result) => result.jobStatus?.[job!.id])

      expect(workersThatRanTheJob).toHaveLength(1)

      const remainingJobs = await payload.count({
        collection: 'payload-jobs',
        where: { id: { equals: job!.id } },
      })

      expect(remainingJobs.totalDocs).toBe(0)
    })

    it('should preserve runByID support for a future job with an error', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      const job = await payload.jobs.queue({
        input: { message: 'explicit future errored job' },
        queue,
        task: 'CreateSimple',
        waitUntil: new Date(Date.now() + 60_000),
      })
      await payload.update({ id: job.id, collection: 'payload-jobs', data: { hasError: true } })

      const result = await payload.jobs.runByID({ id: job.id, silent: true })

      expect(result.jobStatus?.[job.id]?.status).toBe('success')

      // Retained jobs can be rerun manually; completed jobs awaiting deletion cannot.
      const rerun = await payload.jobs.runByID({ id: job.id, silent: true })
      expect(rerun.jobStatus?.[job.id]?.status).toBe('success')
      payload.config.jobs.deleteJobOnComplete = true
      const duringCleanup = await payload.jobs.runByID({ id: job.id, silent: true })
      expect(duringCleanup.noJobsRemaining).toBe(true)
    })

    it('should not run a job by ID that another runner is already processing', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      const message = 'run by ID while processing'
      const [job] = await queueJobs({ count: 1, message })

      await payload.update({
        id: job!.id,
        collection: 'payload-jobs',
        data: { processing: true },
      })

      const result = await payload.jobs.runByID({ id: job!.id, silent: true })

      expect(result.noJobsRemaining).toBe(true)
      expect(await countSimplesByMessage({ message })).toEqual({})
    })
  })

  describe('atomic claim failure recovery', () => {
    const queue = 'claim-failure-recovery'

    beforeEach(() => {
      _internal_jobSystemGlobals.shouldAutoRun = false
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await payload.db.deleteMany({
        collection: 'payload-jobs',
        where: { queue: { equals: queue } },
      })
      await payload.delete({ collection: 'simple', where: { id: { exists: true } } })
    })

    const queueJobWithFailedLog = async () => {
      const job = await payload.jobs.queue({
        input: { message: 'joined lock race' },
        queue,
        task: 'CreateSimple',
      })
      const date = new Date().toISOString()
      await payload.update({
        id: job.id,
        collection: 'payload-jobs',
        data: {
          log: [
            {
              completedAt: date,
              error: { message: 'Earlier attempt failed' },
              executedAt: date,
              state: 'failed',
              taskID: '1',
              taskSlug: 'CreateSimple',
            },
          ],
        },
      })
      return job
    }

    const waitForJobClaimLock = async (pool: Pool): Promise<boolean> => {
      for (let i = 0; i < 200; i++) {
        const result = await pool.query(
          "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'update \"payload_jobs\"%'",
        )
        if (result.rowCount) {
          return true
        }
        await wait(10)
      }
      return false
    }

    it('should retry a contended batch before reporting the queue is empty', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          payload.jobs.queue({
            input: { message: `contended batch ${i}` },
            queue,
            task: 'CreateSimple',
          }),
        ),
      )
      let candidateCount = 0
      let contended = false
      if (isMongoose(payload)) {
        const model = (payload.db as MongooseAdapter).collections['payload-jobs']!
        const find = model.find.bind(model)
        vi.spyOn(model, 'find').mockImplementation((...args: Parameters<typeof model.find>) => {
          const query = find(...args)
          const exec = query.exec.bind(query)
          if (
            !contended &&
            args[2]?.projection?._id === 1 &&
            Object.keys(args[2].projection).length === 1
          ) {
            contended = true
            vi.spyOn(query, 'exec').mockImplementationOnce(async () => {
              const docs = await exec()
              candidateCount = docs.length
              await model.updateMany(
                { _id: { $in: docs.map((doc) => doc._id) } },
                { processing: true },
              )
              return docs
            })
          }
          return query
        })
      } else {
        const findModule = await import('../../packages/drizzle/src/find/findMany.js')
        const find = findModule.findMany
        vi.spyOn(findModule, 'findMany').mockImplementation(async (args) => {
          const result = await find(args)
          if (!contended && args.collectionSlug === 'payload-jobs' && args.limit === 10) {
            contended = true
            candidateCount = result.docs.length
            await payload.db.updateMany({
              collection: 'payload-jobs',
              data: { processing: true },
              returning: false,
              where: { id: { in: result.docs.map((doc) => doc.id) } },
            })
          }
          return result
        })
      }

      const result = await payload.jobs.run({ queue, silent: true })

      expect(contended).toBe(true)
      expect(candidateCount).toBe(10)
      expect(result.noJobsRemaining).not.toBe(true)
      expect(Object.keys(result.jobStatus ?? {})).toHaveLength(10)
      const outputs = await payload.count({
        collection: 'simple',
        where: { title: { like: 'contended batch' } },
      })
      expect(outputs.totalDocs).toBe(10)
      expect((await payload.jobs.run({ queue, silent: true })).noJobsRemaining).toBe(true)
    })

    it.runIf(process.env.PAYLOAD_DATABASE === 'd1')(
      'should release large D1 batches when reading winners fails',
      async () => {
        await Promise.all(
          Array.from({ length: 105 }, (_, i) =>
            payload.jobs.queue({
              input: { message: `large D1 recovery ${i}` },
              queue,
              task: 'CreateSimple',
            }),
          ),
        )
        const findModule = await import('../../packages/drizzle/src/find/findMany.js')
        const findMany = findModule.findMany
        const error = new Error('Large winner read failure')
        vi.spyOn(findModule, 'findMany')
          .mockImplementationOnce(findMany)
          .mockRejectedValueOnce(error)
        const logged = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

        await expect(
          payload.db.updateJobs({
            data: { processing: true },
            limit: 105,
            returning: true,
            where: { and: [{ processing: { equals: false } }, { queue: { equals: queue } }] },
          }),
        ).rejects.toBe(error)

        const active = await payload.count({
          collection: 'payload-jobs',
          where: { and: [{ processing: { equals: true } }, { queue: { equals: queue } }] },
        })
        expect(active.totalDocs).toBe(0)
        expect(logged).not.toHaveBeenCalled()
      },
    )

    it.runIf(process.env.PAYLOAD_DATABASE === 'd1')(
      'should claim batches larger than the D1 bound-parameter limit',
      async () => {
        const jobs = await Promise.all(
          Array.from({ length: 105 }, (_, i) =>
            payload.jobs.queue({
              input: { message: `large D1 batch ${i}` },
              queue,
              task: 'CreateSimple',
            }),
          ),
        )

        const result = await payload.db.updateJobs({
          data: { processing: true },
          limit: jobs.length,
          returning: true,
          where: { and: [{ processing: { equals: false } }, { queue: { equals: queue } }] },
        })

        expect(result).toHaveLength(jobs.length)
      },
    )

    it.runIf(process.env.PAYLOAD_DATABASE === 'postgres').each(['and', 'AND'])(
      'should recheck base eligibility after a joined SQL claim waits for a row lock (%s)',
      async (conjunction) => {
        const job = await queueJobWithFailedLog()
        const pool = (payload.db as unknown as { pool: Pool }).pool
        const blocker = await pool.connect()
        let claiming: ReturnType<typeof payload.db.updateJobs> | undefined
        try {
          await blocker.query('BEGIN')
          await blocker.query('SELECT id FROM payload_jobs WHERE id = $1 FOR UPDATE', [job.id])
          claiming = payload.db.updateJobs({
            data: { processing: true },
            limit: 10,
            returning: true,
            where: {
              [conjunction]: [
                { processing: { equals: false } },
                { completedAt: { exists: false } },
                { queue: { equals: queue } },
                { 'log.taskSlug': { equals: 'CreateSimple' } },
              ],
            },
          })
          expect(await waitForJobClaimLock(pool)).toBe(true)
          await blocker.query(
            'UPDATE payload_jobs SET processing = false, completed_at = NOW() WHERE id = $1',
            [job.id],
          )
          await blocker.query('COMMIT')
          expect(await claiming).toEqual([])
        } finally {
          await blocker.query('ROLLBACK')
          blocker.release()
          await claiming
        }
      },
    )

    it.runIf(process.env.PAYLOAD_DATABASE === 'postgres').each([
      { conjunction: 'or', matchingLog: false },
      { conjunction: 'OR', matchingLog: false },
      { conjunction: 'or', matchingLog: true },
      { conjunction: 'OR', matchingLog: true },
    ])(
      'should recheck mixed joined OR eligibility after a row-lock wait ($conjunction, matching log: $matchingLog)',
      async ({ conjunction, matchingLog }) => {
        const job = await queueJobWithFailedLog()
        const pool = (payload.db as unknown as { pool: Pool }).pool
        const blocker = await pool.connect()
        let claiming: ReturnType<typeof payload.db.updateJobs> | undefined
        try {
          await blocker.query('BEGIN')
          await blocker.query('SELECT id FROM payload_jobs WHERE id = $1 FOR UPDATE', [job.id])
          claiming = payload.db.updateJobs({
            data: { processing: true },
            limit: 10,
            returning: true,
            where: {
              and: [
                { processing: { equals: false } },
                { completedAt: { exists: false } },
                { queue: { equals: queue } },
                {
                  [conjunction]: [
                    { totalTried: { equals: 0 } },
                    { 'log.taskSlug': { equals: matchingLog ? 'CreateSimple' : 'DoNothingTask' } },
                  ],
                },
              ],
            },
          })
          expect(await waitForJobClaimLock(pool)).toBe(true)
          await blocker.query('UPDATE payload_jobs SET total_tried = 1 WHERE id = $1', [job.id])
          await blocker.query('COMMIT')
          expect(await claiming).toHaveLength(matchingLog ? 1 : 0)
        } finally {
          await blocker.query('ROLLBACK')
          blocker.release()
          await claiming
        }
      },
    )

    it.skipIf(isMongoose())(
      'should release SQL claims if reading winners fails without a transaction',
      async () => {
        const job = await payload.jobs.queue({
          input: { message: 'winner read failure' },
          queue,
          task: 'CreateSimple',
        })
        const findModule = await import('../../packages/drizzle/src/find/findMany.js')
        const findMany = findModule.findMany
        const error = new Error('Injected winner read failure')
        vi.spyOn(findModule, 'findMany')
          .mockImplementationOnce(findMany)
          .mockRejectedValueOnce(error)

        await expect(
          payload.db.updateJobs({
            data: { processing: true },
            limit: 10,
            returning: true,
            where: { and: [{ processing: { equals: false } }, { queue: { equals: queue } }] },
          }),
        ).rejects.toBe(error)

        const after = await payload.findByID({ id: job.id, collection: 'payload-jobs' })
        expect(after.processing).toBe(false)
      },
    )

    it.skipIf(isMongoose())(
      'should recheck SQL eligibility after selecting candidates',
      async () => {
        const job = await payload.jobs.queue({
          input: { message: 'stale eligibility' },
          queue,
          task: 'CreateSimple',
        })
        const findModule = await import('../../packages/drizzle/src/find/findMany.js')
        const findMany = findModule.findMany
        vi.spyOn(findModule, 'findMany').mockImplementationOnce(async (args) => {
          const result = await findMany(args)
          // Another runner finishes this retained job between selection and claim.
          await payload.update({
            id: job.id,
            collection: 'payload-jobs',
            data: {
              completedAt: new Date().toISOString(),
              processing: false,
            },
          })
          return result
        })

        const result = await payload.db.updateJobs({
          data: { processing: true },
          limit: 10,
          returning: true,
          where: {
            and: [
              { processing: { equals: false } },
              { completedAt: { exists: false } },
              { queue: { equals: queue } },
            ],
          },
        })

        expect(result).toEqual([])
        const completed = await payload.findByID({ id: job.id, collection: 'payload-jobs' })
        expect(completed.processing).toBe(false)
      },
    )

    it.skipIf(isMongoose())(
      'should claim a base-matching OR when the joined log is absent',
      async () => {
        const job = await payload.jobs.queue({
          input: { message: 'missing joined log' },
          queue,
          task: 'CreateSimple',
        })

        const result = await payload.db.updateJobs({
          data: { processing: true },
          limit: 10,
          returning: true,
          where: {
            and: [
              { processing: { equals: false } },
              { queue: { equals: queue } },
              {
                or: [
                  { totalTried: { equals: 0 } },
                  { 'log.taskSlug': { equals: 'DoNothingTask' } },
                ],
              },
            ],
          },
        })

        expect(result?.map((claimed) => claimed.id)).toEqual([job.id])
      },
    )

    it.skipIf(isMongoose())(
      'should require joined claim conditions to match the same log entry',
      async () => {
        const job = await payload.jobs.queue({
          input: { message: 'same log entry' },
          queue,
          task: 'CreateSimple',
        })
        const date = new Date().toISOString()
        const makeLog = (matching: boolean) => [
          {
            completedAt: date,
            error: { message: 'fixture' },
            executedAt: date,
            state: matching ? ('failed' as const) : ('succeeded' as const),
            taskID: '1',
            taskSlug: 'CreateSimple' as const,
          },
          {
            completedAt: date,
            error: { message: 'fixture' },
            executedAt: date,
            state: matching ? ('succeeded' as const) : ('failed' as const),
            taskID: '2',
            taskSlug: 'DoNothingTask' as const,
          },
        ]
        await payload.update({
          id: job.id,
          collection: 'payload-jobs',
          data: { log: makeLog(true) },
        })
        const findModule = await import('../../packages/drizzle/src/find/findMany.js')
        const findMany = findModule.findMany
        vi.spyOn(findModule, 'findMany').mockImplementationOnce(async (args) => {
          const result = await findMany(args)
          expect(result.docs).toHaveLength(1)
          await payload.update({
            id: job.id,
            collection: 'payload-jobs',
            data: { log: makeLog(false) },
          })
          return result
        })

        const result = await payload.db.updateJobs({
          data: { processing: true },
          limit: 10,
          returning: true,
          where: {
            and: [
              { processing: { equals: false } },
              { queue: { equals: queue } },
              { 'log.taskSlug': { equals: 'CreateSimple' } },
              { 'log.state': { equals: 'failed' } },
            ],
          },
        })

        expect(result).toEqual([])
      },
    )

    it.skipIf(isMongoose())(
      'should return current SQL job input after an edit between selection and claim',
      async () => {
        const job = await payload.jobs.queue({
          input: { message: 'old input' },
          queue,
          task: 'CreateSimple',
        })
        const findModule = await import('../../packages/drizzle/src/find/findMany.js')
        const findMany = findModule.findMany
        vi.spyOn(findModule, 'findMany').mockImplementationOnce(async (args) => {
          const result = await findMany(args)
          await payload.update({
            id: job.id,
            collection: 'payload-jobs',
            data: { input: { message: 'new input' } },
          })
          return result
        })

        const result = await payload.db.updateJobs({
          data: { processing: true },
          limit: 10,
          returning: true,
          where: { and: [{ processing: { equals: false } }, { queue: { equals: queue } }] },
        })

        expect(result?.[0]?.input).toEqual({ message: 'new input' })
      },
    )

    it.skipIf(isMongoose())(
      'should roll back the claim transaction when the adapter throws',
      async () => {
        await payload.jobs.queue({
          input: { message: 'transaction failure' },
          queue,
          task: 'CreateSimple',
        })
        const sessionsBefore = Object.keys(payload.db.sessions)
        const error = new Error('Injected claim failure')
        vi.spyOn(payload.db, 'updateJobs').mockRejectedValueOnce(error)

        await expect(payload.jobs.run({ queue, silent: true })).rejects.toBe(error)
        expect(Object.keys(payload.db.sessions)).toEqual(sessionsBefore)
      },
    )

    it.runIf(isMongoose())(
      'should release earlier MongoDB claims if a later batch claim fails',
      async () => {
        const first = await payload.jobs.queue({
          input: { message: 'partial claim 1' },
          queue,
          task: 'CreateSimple',
        })
        await payload.jobs.queue({
          input: { message: 'partial claim 2' },
          queue,
          task: 'CreateSimple',
        })
        const model = (payload.db as MongooseAdapter).collections['payload-jobs']!
        const originalClaim = model.findOneAndUpdate.bind(model)
        const error = new Error('Injected second claim failure')
        vi.spyOn(model, 'findOneAndUpdate')
          .mockImplementationOnce(originalClaim)
          .mockImplementationOnce(() => {
            throw error
          })

        await expect(payload.jobs.run({ queue, silent: true })).rejects.toBe(error)
        const afterFailure = await payload.findByID({ id: first.id, collection: 'payload-jobs' })
        expect(afterFailure.processing).toBe(false)
        const recovery = await payload.jobs.run({ queue, silent: true })
        expect(Object.keys(recovery.jobStatus ?? {})).toHaveLength(2)
      },
    )

    it.runIf(isMongoose())(
      'should return a batch to only one MongoDB runner after both select the same candidates',
      async () => {
        payload.config.jobs.deleteJobOnComplete = false
        const jobs = await Promise.all(
          Array.from({ length: 3 }, (_, i) =>
            payload.jobs.queue({
              input: { message: `deterministic claim ${i}` },
              queue,
              task: 'CreateSimple',
            }),
          ),
        )
        const model = (payload.db as MongooseAdapter).collections['payload-jobs']!
        const originalFind = model.find.bind(model)
        let reads = 0
        let release!: () => void
        const bothRead = new Promise<void>((resolve) => {
          release = resolve
        })
        vi.spyOn(model, 'find').mockImplementation((...args: Parameters<typeof model.find>) => {
          const query = originalFind(...args)
          const execute = query.exec.bind(query)
          if (args[2]?.projection?._id === 1) {
            vi.spyOn(query, 'exec').mockImplementation(async () => {
              const docs = await execute()
              reads++
              if (reads === 2) {
                release()
              }
              await bothRead
              return docs
            })
          }
          return query
        })

        const results = await Promise.all([
          payload.jobs.run({ queue, silent: true }),
          payload.jobs.run({ queue, silent: true }),
        ])

        expect(reads).toBeGreaterThanOrEqual(2)
        for (const job of jobs) {
          expect(results.filter((result) => result.jobStatus?.[job.id])).toHaveLength(1)
        }
        const outputs = await payload.count({
          collection: 'simple',
          where: { title: { like: 'deterministic claim' } },
        })
        expect(outputs.totalDocs).toBe(3)
      },
    )
  })

  describe('job claim hooks and depth population', () => {
    const queue = 'claim-hooks-depth'
    let originalDepth: number | undefined
    let originalFields: (typeof payload.collections)['payload-jobs']['config']['fields']
    let originalHooks: (typeof payload.collections)['payload-jobs']['config']['hooks']
    let originalRunHooks: boolean | undefined

    beforeEach(() => {
      _internal_jobSystemGlobals.shouldAutoRun = false
      originalDepth = payload.config.jobs.depth
      originalRunHooks = payload.config.jobs.runHooks
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      originalFields = [...jobsCollectionConfig.fields]
      originalHooks = {
        ...jobsCollectionConfig.hooks,
        afterChange: [...(jobsCollectionConfig.hooks?.afterChange ?? [])],
        afterOperation: [...(jobsCollectionConfig.hooks?.afterOperation ?? [])],
        afterRead: [...(jobsCollectionConfig.hooks?.afterRead ?? [])],
        beforeChange: [...(jobsCollectionConfig.hooks?.beforeChange ?? [])],
        beforeOperation: [...(jobsCollectionConfig.hooks?.beforeOperation ?? [])],
        beforeValidate: [...(jobsCollectionConfig.hooks?.beforeValidate ?? [])],
      }
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      payload.config.jobs.depth = originalDepth
      payload.config.jobs.runHooks = originalRunHooks
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.fields = originalFields
      jobsCollectionConfig.hooks = originalHooks
      await payload.db.deleteMany({
        collection: 'payload-jobs',
        where: { queue: { equals: queue } },
      })
      await payload.delete({ collection: 'simple', where: { id: { exists: true } } })
    })

    it('should preserve pending-to-processing transition semantics in custom job hooks under concurrent workers', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.runHooks = true

      const claimBeforeChanges: Array<{
        id: number | string
        nextProcessing: boolean | null | undefined
        originalProcessing: boolean | null | undefined
      }> = []
      const claimAfterChanges: Array<{
        currentProcessing: boolean | null | undefined
        id: number | string
        previousProcessing: boolean | null | undefined
      }> = []

      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        afterChange: [
          ...(jobsCollectionConfig.hooks?.afterChange ?? []),
          ({ doc, operation, previousDoc }) => {
            if (operation === 'update' && doc?.processing === true && !doc?.log?.length) {
              claimAfterChanges.push({
                id: doc.id,
                currentProcessing: doc.processing,
                previousProcessing: previousDoc?.processing,
              })
            }
            return doc
          },
        ],
        beforeChange: [
          ...(jobsCollectionConfig.hooks?.beforeChange ?? []),
          ({ data, operation, originalDoc }) => {
            if (
              operation === 'update' &&
              data?.processing === true &&
              !data?.log?.length &&
              originalDoc
            ) {
              claimBeforeChanges.push({
                id: originalDoc.id,
                nextProcessing: data.processing,
                originalProcessing: originalDoc.processing,
              })
            }
            return data
          },
        ],
      }

      const batchJobs = await Promise.all(
        Array.from({ length: 3 }, (_, i) =>
          payload.jobs.queue({
            input: { message: `hook transition batch ${i}` },
            queue,
            task: 'CreateSimple',
          }),
        ),
      )

      await Promise.all(Array.from({ length: 5 }, () => payload.jobs.run({ queue, silent: true })))

      const byIDJob = await payload.jobs.queue({
        input: { message: 'hook transition runByID' },
        queue,
        task: 'CreateSimple',
      })

      await Promise.all(
        Array.from({ length: 5 }, () => payload.jobs.runByID({ id: byIDJob.id, silent: true })),
      )

      const allJobIDs = [...batchJobs.map((job) => job.id), byIDJob.id]

      expect(claimBeforeChanges).toHaveLength(allJobIDs.length)
      expect(claimAfterChanges).toHaveLength(allJobIDs.length)

      for (const jobID of allJobIDs) {
        expect(claimBeforeChanges.filter((entry) => entry.id === jobID)).toEqual([
          {
            id: jobID,
            nextProcessing: true,
            originalProcessing: false,
          },
        ])
        expect(claimAfterChanges.filter((entry) => entry.id === jobID)).toEqual([
          {
            id: jobID,
            currentProcessing: true,
            previousProcessing: false,
          },
        ])
      }
    })

    it('should keep operation-hook reads accurate without consuming the previous claim state', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.runHooks = true
      const job = await payload.jobs.queue({
        input: { message: 'operation hook read' },
        queue,
        task: 'CreateSimple',
      })
      const observedReads: boolean[] = []
      const previousStates: boolean[] = []
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        beforeChange: [
          ...(jobsCollectionConfig.hooks?.beforeChange ?? []),
          ({ data, originalDoc }) => {
            if (data.processing === true && !data.log?.length) {
              previousStates.push(originalDoc!.processing)
            }
            return data
          },
        ],
        beforeOperation: [
          ...(jobsCollectionConfig.hooks?.beforeOperation ?? []),
          async ({ args, operation, req }) => {
            if (operation === 'update' && args.data?.processing === true && !args.data?.log) {
              const result = await payload.find({
                collection: 'payload-jobs',
                req,
                where: { id: { equals: job.id } },
              })
              observedReads.push(result.docs[0]!.processing!)
            }
            return args
          },
        ],
      }

      const result = await payload.jobs.runByID({ id: job.id, silent: true })

      expect(result.jobStatus?.[job.id]?.status).toBe('success')
      expect(observedReads).toEqual([true])
      expect(previousStates).toEqual([false])
    })

    it('should restrict hook-modified batch queries to this runners claimed jobs', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.runHooks = true
      const ownedJob = await payload.jobs.queue({
        input: { message: 'owned claim' },
        queue,
        task: 'CreateSimple',
      })
      const foreignJob = await payload.jobs.queue({
        input: { message: 'foreign claim' },
        queue,
        task: 'CreateSimple',
      })
      await payload.update({
        id: foreignJob.id,
        collection: 'payload-jobs',
        data: { processing: true },
      })
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        beforeOperation: [
          ...(jobsCollectionConfig.hooks?.beforeOperation ?? []),
          ({ args, operation }) => {
            if (operation === 'update' && args.data?.processing === true && !args.data?.log) {
              args.where = { queue: { equals: queue } }
              args.limit = 0
            }
            return args
          },
        ],
      }

      const result = await payload.jobs.runByID({ id: ownedJob.id, silent: true })

      expect(Object.keys(result.jobStatus ?? {})).toEqual([String(ownedJob.id)])
      const foreignAfter = await payload.findByID({ id: foreignJob.id, collection: 'payload-jobs' })
      expect(foreignAfter.processing).toBe(true)
      expect(foreignAfter.completedAt).toBeFalsy()
      const outputs = await payload.find({
        collection: 'simple',
        where: { title: { equals: 'foreign claim' } },
      })
      expect(outputs.totalDocs).toBe(0)
    })

    it('should release the claim when a document-level hook throws so failed jobs are not stranded as processing', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.runHooks = true

      const job1 = await payload.jobs.queue({
        input: { message: 'doc hook failure job 1' },
        queue,
        task: 'CreateSimple',
      })
      const job2 = await payload.jobs.queue({
        input: { message: 'doc hook failure job 2' },
        queue,
        task: 'CreateSimple',
      })

      let shouldRejectJob1Claim = true
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        beforeChange: [
          ...(jobsCollectionConfig.hooks?.beforeChange ?? []),
          ({ data, operation, originalDoc }) => {
            if (
              shouldRejectJob1Claim &&
              operation === 'update' &&
              data?.processing === true &&
              originalDoc?.id === job1.id
            ) {
              throw new Error('Claim rejected by beforeChange hook')
            }
            return data
          },
        ],
      }

      const firstRun = await payload.jobs.run({ queue, silent: true })

      expect(firstRun.jobStatus?.[job1.id]).toBeUndefined()
      expect(firstRun.jobStatus?.[job2.id]?.status).toBe('success')

      const job1AfterFirstRun = await payload.findByID({
        id: job1.id,
        collection: 'payload-jobs',
      })
      const job2AfterFirstRun = await payload.findByID({
        id: job2.id,
        collection: 'payload-jobs',
      })

      expect(job1AfterFirstRun.processing).toBe(false)
      expect(job1AfterFirstRun.completedAt).toBeFalsy()
      expect(job2AfterFirstRun.processing).toBe(false)
      expect(job2AfterFirstRun.completedAt).toBeTruthy()

      shouldRejectJob1Claim = false
      const secondRun = await payload.jobs.run({ queue, silent: true })

      expect(secondRun.jobStatus?.[job1.id]?.status).toBe('success')

      const job1AfterSecondRun = await payload.findByID({
        id: job1.id,
        collection: 'payload-jobs',
      })

      expect(job1AfterSecondRun.processing).toBe(false)
      expect(job1AfterSecondRun.completedAt).toBeTruthy()
    })

    it.each([
      { depth: 0, runHooks: true },
      { depth: 1, runHooks: false },
    ])(
      'should execute claims with hidden and unselected processing at depth=$depth, runHooks=$runHooks',
      async ({ depth, runHooks }) => {
        payload.config.jobs.deleteJobOnComplete = false
        payload.config.jobs.depth = depth
        payload.config.jobs.runHooks = runHooks
        const jobsCollectionConfig = payload.collections['payload-jobs'].config
        jobsCollectionConfig.fields = jobsCollectionConfig.fields.map((field) =>
          'name' in field && field.name === 'processing' ? { ...field, hidden: true } : field,
        )
        jobsCollectionConfig.hooks.beforeOperation = [
          ...(jobsCollectionConfig.hooks.beforeOperation ?? []),
          ({ args, operation }) =>
            operation === 'update' ? { ...args, select: { processing: false } } : args,
        ]

        const job = await payload.jobs.queue({
          input: { message: 'hidden and unselected processing' },
          queue,
          task: 'CreateSimple',
        })
        const result = await payload.jobs.run({ queue, silent: true })
        expect(result.jobStatus?.[job.id]?.status).toBe('success')
        const visible = await payload.findByID({ id: job.id, collection: 'payload-jobs' })
        expect(visible.processing).toBeUndefined()
      },
    )

    it('should preserve native Request headers and URL in claim hooks', async () => {
      payload.config.jobs.runHooks = true
      const job = await payload.jobs.queue({
        input: { message: 'request metadata' },
        queue,
        task: 'CreateSimple',
      })
      const observed: unknown[] = []
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        beforeChange: [
          ...(jobsCollectionConfig.hooks?.beforeChange ?? []),
          ({ data, req }) => {
            if (data.processing === true && !data.log?.length) {
              observed.push([req.headers.get('x-claim-test'), req.url, req.method])
            }
            return data
          },
        ],
      }
      const req = await createLocalReq(
        {
          req: new Request('https://example.com/run-jobs', {
            headers: { 'x-claim-test': 'preserved' },
            method: 'POST',
          }),
        },
        payload,
      )

      await payload.jobs.runByID({ id: job.id, req, silent: true })

      expect(observed).toEqual([['preserved', 'https://example.com/run-jobs', 'POST']])
    })

    it('should hold a vetoed hook claim until cleanup so another runner cannot acquire it early', async () => {
      payload.config.jobs.runHooks = true
      payload.config.jobs.deleteJobOnComplete = false
      const job = await payload.jobs.queue({
        input: { message: 'veto claim' },
        queue,
        task: 'CreateSimple',
      })
      let vetoed = false
      let attempted = false
      let competingRun: Awaited<ReturnType<typeof payload.jobs.runByID>> | undefined
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.fields = jobsCollectionConfig.fields.map((field) =>
        'name' in field && field.name === 'processing' ? { ...field, hidden: true } : field,
      )
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        afterChange: [
          ...(jobsCollectionConfig.hooks?.afterChange ?? []),
          async ({ doc }) => {
            if (vetoed && !attempted && doc.processing === false) {
              attempted = true
              competingRun = await payload.jobs.runByID({ id: job.id, silent: true })
            }
            return doc
          },
        ],
        beforeChange: [
          ...(jobsCollectionConfig.hooks?.beforeChange ?? []),
          ({ data }) => {
            if (!vetoed && data.processing === true && !data.log?.length) {
              vetoed = true
              data.processing = false
            }
            return data
          },
        ],
        beforeOperation: [
          ...(jobsCollectionConfig.hooks?.beforeOperation ?? []),
          ({ args, operation }) =>
            operation === 'update' ? { ...args, select: { processing: false } } : args,
        ],
      }

      const result = await payload.jobs.runByID({ id: job.id, silent: true })

      expect(competingRun?.noJobsRemaining).toBe(true)
      expect(Object.keys(result.jobStatus ?? {})).toHaveLength(0)
      const after = await payload.findByID({
        id: job.id,
        collection: 'payload-jobs',
        showHiddenFields: true,
      })
      expect(after.processing).toBe(false)
      expect(after.completedAt).toBeFalsy()
    })

    it('should execute successful hook claims when releasing a failed claim throws', async () => {
      payload.config.jobs.runHooks = true
      payload.config.jobs.deleteJobOnComplete = false
      const failed = await payload.jobs.queue({
        input: { message: 'failed hook claim' },
        queue,
        task: 'CreateSimple',
      })
      const successful = await payload.jobs.queue({
        input: { message: 'successful hook claim' },
        queue,
        task: 'CreateSimple',
      })
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        beforeChange: [
          ...(jobsCollectionConfig.hooks?.beforeChange ?? []),
          ({ data, originalDoc }) => {
            if (data.processing === true && originalDoc?.id === failed.id) {
              throw new Error('Reject this claim')
            }
            return data
          },
        ],
      }
      const releaseError = new Error('Transient failed-claim release error')
      const update = payload.db.updateJobs.bind(payload.db)
      vi.spyOn(payload.db, 'updateJobs').mockImplementation((args) => {
        if (!args.id && args.data.processing === false) {
          return Promise.reject(releaseError)
        }
        return update(args)
      })
      const logged = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

      const result = await payload.jobs.run({ queue, silent: true })

      expect(result.jobStatus?.[successful.id]?.status).toBe('success')
      expect(result.jobStatus?.[failed.id]).toBeUndefined()
      expect(logged).toHaveBeenCalledWith(expect.objectContaining({ err: releaseError }))
      const after = await payload.findByID({ id: successful.id, collection: 'payload-jobs' })
      expect(after.processing).toBe(false)
      expect(after.completedAt).toBeTruthy()
    })

    it('should preserve the hook error if releasing its claims also fails', async () => {
      payload.config.jobs.runHooks = true
      await payload.jobs.queue({
        input: { message: 'hook and release failure' },
        queue,
        task: 'CreateSimple',
      })
      const hookError = new Error('Original hook failure')
      const releaseError = new Error('Secondary release failure')
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        beforeOperation: [
          ...(jobsCollectionConfig.hooks?.beforeOperation ?? []),
          ({ args, operation }) => {
            if (operation === 'update' && args.data?.processing === true) {
              throw hookError
            }
            return args
          },
        ],
      }
      const updateJobs = payload.db.updateJobs.bind(payload.db)
      const updateSpy = vi.spyOn(payload.db, 'updateJobs').mockImplementation((args) => {
        if (args.data.processing === false) {
          return Promise.reject(releaseError)
        }
        return updateJobs(args)
      })
      const logged = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

      await expect(payload.jobs.run({ queue, silent: true })).rejects.toBe(hookError)

      expect(logged).toHaveBeenCalledWith(expect.objectContaining({ err: releaseError }))
      updateSpy.mockRestore()
      logged.mockRestore()
    })

    it('should release all claimed jobs when an operation-level hook throws during claiming', async () => {
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.runHooks = true

      const job1 = await payload.jobs.queue({
        input: { message: 'op hook failure job 1' },
        queue,
        task: 'CreateSimple',
      })
      const job2 = await payload.jobs.queue({
        input: { message: 'op hook failure job 2' },
        queue,
        task: 'CreateSimple',
      })

      let shouldThrowInBeforeOperation = true
      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.hooks = {
        ...jobsCollectionConfig.hooks,
        beforeOperation: [
          ...(jobsCollectionConfig.hooks?.beforeOperation ?? []),
          ({ args, operation }) => {
            if (
              shouldThrowInBeforeOperation &&
              operation === 'update' &&
              (args.data as { processing?: boolean } | undefined)?.processing === true
            ) {
              throw new Error('Operation-level claim hook failure')
            }
            return args
          },
        ],
      }

      await expect(payload.jobs.run({ queue, silent: true })).rejects.toThrow(
        'Operation-level claim hook failure',
      )

      const [job1AfterFailedRun, job2AfterFailedRun] = await Promise.all([
        payload.findByID({ id: job1.id, collection: 'payload-jobs' }),
        payload.findByID({ id: job2.id, collection: 'payload-jobs' }),
      ])

      expect(job1AfterFailedRun.processing).toBe(false)
      expect(job1AfterFailedRun.completedAt).toBeFalsy()
      expect(job2AfterFailedRun.processing).toBe(false)
      expect(job2AfterFailedRun.completedAt).toBeFalsy()

      shouldThrowInBeforeOperation = false
      const recoveryRun = await payload.jobs.run({ queue, silent: true })

      expect(recoveryRun.jobStatus?.[job1.id]?.status).toBe('success')
      expect(recoveryRun.jobStatus?.[job2.id]?.status).toBe('success')
    })

    it('should populate relationships on claimed jobs when jobs.depth is greater than 0 alongside concurrent workers', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      const targetSimple = await payload.create({
        collection: 'simple',
        data: { title: 'depth-populated-target' },
      })

      const jobsCollectionConfig = payload.collections['payload-jobs'].config
      jobsCollectionConfig.fields = [
        ...jobsCollectionConfig.fields,
        {
          name: 'relatedSimple',
          type: 'relationship',
          hooks: {
            afterRead: [
              ({ siblingData }) =>
                (siblingData?.input as { simpleID?: number | string } | undefined)?.simpleID,
            ],
            beforeChange: [
              ({ siblingData }) => {
                delete siblingData.relatedSimple
              },
            ],
          },
          relationTo: 'simple',
          virtual: true,
        },
      ]

      const inlineWorkflow = payload.config.jobs.workflows?.find(
        (workflow) => workflow.slug === 'inlineTaskTest',
      )
      const originalHandler = inlineWorkflow?.handler
      const observedRelatedSimples: unknown[] = []

      if (!inlineWorkflow || typeof originalHandler !== 'function') {
        throw new Error('Expected inlineTaskTest workflow handler to be registered')
      }

      inlineWorkflow.handler = async (handlerArgs) => {
        observedRelatedSimples.push(
          (handlerArgs.job as unknown as { relatedSimple?: unknown }).relatedSimple,
        )
        return originalHandler(handlerArgs)
      }

      try {
        payload.config.jobs.depth = 1
        payload.config.jobs.runHooks = false

        const depth1Job = await payload.jobs.queue({
          input: {
            message: 'depth-1-workflow-run',
            // @ts-expect-error extra input property for relationship population test
            simpleID: targetSimple.id,
          },
          queue,
          workflow: 'inlineTaskTest',
        })

        const results = await Promise.all(
          Array.from({ length: 5 }, () => payload.jobs.run({ queue, silent: true })),
        )

        const workersThatRanJob = results.filter((result) => result.jobStatus?.[depth1Job.id])
        expect(workersThatRanJob).toHaveLength(1)
        expect(observedRelatedSimples).toHaveLength(1)
        expect(observedRelatedSimples[0]).toMatchObject({
          id: targetSimple.id,
          title: 'depth-populated-target',
        })

        observedRelatedSimples.length = 0
        payload.config.jobs.depth = 0
        payload.config.jobs.runHooks = true

        await payload.jobs.queue({
          input: {
            message: 'depth-0-workflow-run',
            // @ts-expect-error extra input property for relationship population test
            simpleID: targetSimple.id,
          },
          queue,
          workflow: 'inlineTaskTest',
        })

        await payload.jobs.run({ queue, silent: true })

        expect(observedRelatedSimples).toEqual([targetSimple.id])
      } finally {
        inlineWorkflow.handler = originalHandler
      }
    })
  })

  it('ensure backoff strategy of task is respected', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'retriesBackoffTest',
      input: {
        message: 'hello',
      },
    })

    let hasJobsRemaining = true
    let firstGotNoJobs = null

    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    // Keep running until no jobs found. If no jobs found, wait for 1.6 seconds to see if any new jobs are added
    // (Specifically here we want to see if the backoff strategy is respected and thus need to wait for `waitUntil`)
    while (
      hasJobsRemaining ||
      !firstGotNoJobs ||
      new Date().getTime() - firstGotNoJobs.getTime() < 3000
    ) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        if (hasJobsRemaining) {
          firstGotNoJobs = new Date()
          hasJobsRemaining = false
        }
      } else {
        firstGotNoJobs = null
        hasJobsRemaining = true
      }

      // Add a 100ms delay before the next iteration
      await delay(100)
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })
    expect(jobAfterRun.totalTried).toBe(5)
    expect((jobAfterRun.taskStatus as JobTaskStatus).inline?.['1']?.totalTried).toBe(5)

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(4)

    /*
    Job.input.timeTried may look something like this:
    timeTried: {
            '0': '2024-10-07T16:05:49.300Z',
            '1': '2024-10-07T16:05:49.469Z',
            '2': '2024-10-07T16:05:49.779Z',
            '3': '2024-10-07T16:05:50.388Z',
            '4': '2024-10-07T16:05:51.597Z'
          }
     Convert this into an array, each item is the duration between the fails. So this should have 4 items
    */
    const timeTried: {
      [key: string]: string
      // @ts-expect-error timeTried is new arbitrary data and not in the type
    } = jobAfterRun.input.timeTried

    const durations = Object.values(timeTried)
      .map((time, index, arr) => {
        if (index === arr.length - 1) {
          return null
        }
        return new Date(arr[index + 1] as string).getTime() - new Date(time).getTime()
      })
      .filter((p) => p !== null)

    expect(durations).toHaveLength(4)
    expect(durations[0]).toBeGreaterThan(300)
    expect(durations[1]).toBeGreaterThan(600)
    expect(durations[2]).toBeGreaterThan(1200)
    expect(durations[3]).toBeGreaterThan(2400)
  })

  it('ensure jobs run in FIFO order by default', async () => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 1',
      },
    })

    await new Promise((resolve) => setTimeout(resolve, 100))

    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 2',
      },
    })

    await payload.jobs.run({
      sequential: true,
      silent: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      sort: 'createdAt',
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs?.[0]?.title).toBe('task 1')
    expect(allSimples.docs?.[1]?.title).toBe('task 2')
  })

  it('ensure jobs can run LIFO if processingOrder is passed', async () => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 1',
      },
    })

    await new Promise((resolve) => setTimeout(resolve, 100))

    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 2',
      },
    })

    await payload.jobs.run({
      sequential: true,
      silent: true,
      processingOrder: '-createdAt',
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      sort: 'createdAt',
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs?.[0]?.title).toBe('task 2')
    expect(allSimples.docs?.[1]?.title).toBe('task 1')
  })

  it('ensure job config processingOrder using queues object is respected', async () => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      queue: 'lifo',
      input: {
        message: 'task 1',
      },
    })

    await new Promise((resolve) => setTimeout(resolve, 100))

    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      queue: 'lifo',
      input: {
        message: 'task 2',
      },
    })

    await payload.jobs.run({
      sequential: true,
      silent: true,
      queue: 'lifo',
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      sort: 'createdAt',
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs?.[0]?.title).toBe('task 2')
    expect(allSimples.docs?.[1]?.title).toBe('task 1')
  })

  it('can create new inline jobs', async () => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      input: {
        message: 'hello!',
      },
    })

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('hello!')
  })

  it('should respect deleteJobOnComplete true default configuration', async () => {
    const { id } = await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      input: {
        message: 'deleteJobOnComplete test',
      },
    })

    const before = await payload.findByID({ collection: 'payload-jobs', id, disableErrors: true })
    expect(before?.id).toBe(id)

    await payload.jobs.run({ silent: true })

    const after = await payload.findByID({ collection: 'payload-jobs', id, disableErrors: true })
    expect(after).toBeNull()
  })

  it('should not delete failed jobs if deleteJobOnComplete is true', async () => {
    const { id } = await payload.jobs.queue({
      workflow: 'failsImmediately',
      input: {},
    })

    const before = await payload.findByID({ collection: 'payload-jobs', id, disableErrors: true })
    expect(before?.id).toBe(id)

    await payload.jobs.run({ silent: true })

    const after = await payload.findByID({ collection: 'payload-jobs', id, disableErrors: true })
    expect(after?.id).toBe(id)
  })

  it('should respect deleteJobOnComplete false configuration', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const { id } = await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      input: {
        message: 'hello!',
      },
    })

    const before = await payload.findByID({ collection: 'payload-jobs', id, disableErrors: true })
    expect(before?.id).toBe(id)

    await payload.jobs.run({ silent: true })

    const after = await payload.findByID({ collection: 'payload-jobs', id, disableErrors: true })
    expect(after?.id).toBe(id)
  })

  it('should complete a job and save its log with runHooks enabled', async () => {
    const originalRunHooks = payload.config.jobs.runHooks
    const originalDeleteJobOnComplete = payload.config.jobs.deleteJobOnComplete
    const job = await payload.jobs.queue({
      task: 'DoNothingTask',
      input: { message: 'runHooks test' },
    })

    try {
      payload.config.jobs.runHooks = true
      payload.config.jobs.deleteJobOnComplete = false

      await payload.jobs.run({ silent: true })

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
      })

      expect(jobAfterRun.error).toBeFalsy()
      expect(jobAfterRun.hasError).toBe(false)
      expect(jobAfterRun.completedAt).toBeTruthy()
      expect(jobAfterRun.log).toHaveLength(1)
      expect(jobAfterRun.log?.[0]).toMatchObject({
        state: 'succeeded',
        taskSlug: 'DoNothingTask',
      })
    } finally {
      payload.config.jobs.runHooks = originalRunHooks
      payload.config.jobs.deleteJobOnComplete = originalDeleteJobOnComplete
      await payload.delete({ collection: 'payload-jobs', id: job.id })
    }
  })

  it('can queue single tasks', async () => {
    await payload.jobs.queue({
      task: 'CreateSimple',
      input: {
        message: 'from single task',
      },
    })

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('from single task')
  })

  describe('when a queued task slug is no longer registered in config', () => {
    let originalTasks: typeof payload.config.jobs.tasks

    beforeEach(() => {
      originalTasks = payload.config.jobs.tasks
    })

    afterEach(() => {
      payload.config.jobs.tasks = originalTasks
    })

    it('should permanently fail the job after one attempt instead of retrying forever', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'queued before task removal',
        },
      })

      // Simulate a deploy that removed the 'CreateSimple' task from config
      payload.config.jobs.tasks = originalTasks!.filter((t) => t.slug !== 'CreateSimple')

      await payload.jobs.run({ silent: true })

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
      })

      expect(jobAfterRun.hasError).toBe(true)
      expect(jobAfterRun.processing).toBe(false)
      expect(jobAfterRun.totalTried).toBe(1)
    })

    it('should permanently fail when a workflow handler calls a task that has been removed', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        workflow: 'workflowNoRetriesSet',
        input: {
          message: 'queued before referenced task removal',
        },
      })

      payload.config.jobs.tasks = originalTasks!.filter((t) => t.slug !== 'CreateSimple')

      await payload.jobs.run({ silent: true })

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
      })

      expect(jobAfterRun.hasError).toBe(true)
      expect(jobAfterRun.processing).toBe(false)
      expect(jobAfterRun.totalTried).toBe(1)
    })
  })

  it('should not retry a workflow with no retries configured when its handler throws', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'throwsInHandlerNoRetries',
      input: {},
    })

    await payload.jobs.run({ silent: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.processing).toBe(false)
    expect(jobAfterRun.totalTried).toBe(1)
  })

  it('should retry a workflow with retries=1 exactly once when its handler throws', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'throwsInHandlerRetries1',
      input: {},
    })

    let hasJobsRemaining = true
    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })
      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // Initial attempt + 1 retry = 2. Once hasError is true the queue stops picking it up,
    // so the loop naturally bounds at exactly 2 attempts.
    expect(jobAfterRun.totalTried).toBe(2)
    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.processing).toBe(false)
  })

  it('can queue and run via the endpoint single tasks without workflows', async () => {
    const workflowsRef = payload.config.jobs.workflows
    delete payload.config.jobs.workflows
    await payload.jobs.queue({
      task: 'CreateSimple',
      input: {
        message: 'from single task',
      },
    })

    await restClient.GET('/payload-jobs/run?silent=true', {
      headers: {
        Authorization: `JWT ${token}`,
      },
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('from single task')
    payload.config.jobs.workflows = workflowsRef
  })

  // Task rollbacks are not supported in the current version of Payload. This test will be re-enabled when task rollbacks are supported once we figure out the transaction issues
  it.skip('transaction test against payload-jobs collection', async () => {
    // This kinds of emulates what happens when multiple jobs are queued and then run in parallel.
    const runWorkflowFN = async (i: number) => {
      const { id } = await payload.create({
        collection: 'payload-jobs',
        data: {
          input: {
            message: 'Number ' + i,
          },
          taskSlug: 'CreateSimple',
        },
      })

      const _req = await createLocalReq({}, payload)
      const t1Req = isolateObjectProperty(_req, 'transactionID')
      delete t1Req.transactionID

      await initTransaction(t1Req)

      await payload.update({
        collection: 'payload-jobs',
        id,
        req: t1Req,
        data: {
          input: {
            message: 'Number ' + i + ' Update 1',
          },
          processing: true,
          taskSlug: 'CreateSimple',
        },
      })

      /**
       * T1 start
       */

      const t2Req = isolateObjectProperty(t1Req, 'transactionID')
      delete t2Req.transactionID
      //
      await initTransaction(t2Req)

      await payload.update({
        collection: 'payload-jobs',
        id,
        req: t1Req,
        data: {
          input: {
            message: 'Number ' + i + ' Update 2',
          },
          processing: true,
          taskSlug: 'CreateSimple',
        },
      })

      await payload.create({
        collection: 'simple',
        req: t2Req,
        data: {
          title: 'from single task',
        },
      })

      await payload.update({
        collection: 'payload-jobs',
        id,
        req: t1Req,
        data: {
          input: {
            message: 'Number ' + i + ' Update 3',
          },
          processing: true,
          taskSlug: 'CreateSimple',
        },
      })

      await commitTransaction(t2Req)

      /**
       * T1 end
       */

      await payload.update({
        collection: 'payload-jobs',
        id,
        req: t1Req,
        data: {
          input: {
            message: 'Number ' + i + ' Update 4',
          },
          processing: true,
          taskSlug: 'CreateSimple',
        },
      })
      await commitTransaction(t1Req)
    }

    await Promise.all(
      new Array(30).fill(0).map(async (_, i) => {
        await runWorkflowFN(i)
      }),
    )

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(30)
  })

  it('can queue single tasks 8 times', async () => {
    for (let i = 0; i < 8; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })
    }

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(8)
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[7]?.title).toBe('from single task')
  })

  it('can queue single tasks hundreds of times', async () => {
    const numberOfTasks = 150
    // TODO: Ramp up the limit from 150 to 500 or 1000, to test reliability of the database
    payload.config.jobs.deleteJobOnComplete = false
    for (let i = 0; i < numberOfTasks; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })
    }

    await payload.jobs.run({
      silent: true,
      limit: numberOfTasks,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: numberOfTasks,
    })

    expect(allSimples.totalDocs).toBe(numberOfTasks) // Default limit: 10
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[numberOfTasks - 1]?.title).toBe('from single task')
  })

  it('ensure default jobs run limit of 10 works', async () => {
    for (let i = 0; i < 65; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })
    }

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 1000,
    })

    expect(allSimples.totalDocs).toBe(10) // Default limit: 10
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[9]?.title).toBe('from single task')
  })

  it('ensure jobs run limit can be customized', async () => {
    for (let i = 0; i < 110; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })
    }

    await payload.jobs.run({
      limit: 42,
      silent: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 1000,
    })

    expect(allSimples.totalDocs).toBe(42) // Default limit: 10
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[30]?.title).toBe('from single task')
    expect(allSimples.docs[41]?.title).toBe('from single task')
  })

  it('can queue different kinds of single tasks multiple times', async () => {
    for (let i = 0; i < 3; i++) {
      await payload.jobs.queue({
        task: 'CreateSimpleWithDuplicateMessage',
        input: {
          message: 'hello',
        },
      })
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })
      await payload.jobs.queue({
        task: 'CreateSimpleWithDuplicateMessage',
        input: {
          message: 'hello',
        },
      })
    }

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(9)

    let amountOfCreateSimple = 0
    let amountOfCreateSimpleWithDuplicateMessage = 0

    for (const simple of allSimples.docs) {
      if (simple.title === 'from single task') {
        amountOfCreateSimple++
      } else if (simple.title === 'hellohello') {
        amountOfCreateSimpleWithDuplicateMessage++
      }
    }

    expect(amountOfCreateSimple).toBe(3)
    expect(amountOfCreateSimpleWithDuplicateMessage).toBe(6)
  })

  it('can queue external tasks', async () => {
    await payload.jobs.queue({
      task: 'ExternalTask',
      input: {
        message: 'external',
      },
    })

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('external')
  })

  it('can queue external workflow that is running external task', async () => {
    await payload.jobs.queue({
      workflow: 'externalWorkflow',
      input: {
        message: 'externalWorkflow',
      },
    })

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('externalWorkflow')
  })

  it('ensure payload.jobs.runByID works and only runs the specified job', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    let lastJobID: null | number | string = null
    for (let i = 0; i < 3; i++) {
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })
      lastJobID = job.id
    }
    if (!lastJobID) {
      throw new Error('No job ID found after queuing jobs')
    }

    await payload.jobs.runByID({
      id: lastJobID,
      silent: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('from single task')

    const allCompletedJobs = await payload.find({
      collection: 'payload-jobs',
      limit: 100,
      where: {
        completedAt: {
          exists: true,
        },
      },
    })

    expect(allCompletedJobs.totalDocs).toBe(1)
    expect(allCompletedJobs.docs[0]?.id).toBe(lastJobID)
  })

  it('ensure where query for id in payload.jobs.run works and only runs the specified job', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    let lastJobID: null | number | string = null
    for (let i = 0; i < 3; i++) {
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
      })
      lastJobID = job.id
    }
    if (!lastJobID) {
      throw new Error('No job ID found after queuing jobs')
    }

    await payload.jobs.run({
      silent: true,
      where: {
        id: {
          equals: lastJobID,
        },
      },
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('from single task')

    const allCompletedJobs = await payload.find({
      collection: 'payload-jobs',
      limit: 100,
      where: {
        completedAt: {
          exists: true,
        },
      },
    })

    expect(allCompletedJobs.totalDocs).toBe(1)
    expect(allCompletedJobs.docs[0]?.id).toBe(lastJobID)
  })

  it('ensure where query for input data in payload.jobs.run works and only runs the specified job', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    for (let i = 0; i < 3; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: `from single task ${i}`,
        },
      })
    }

    await payload.jobs.run({
      silent: true,
      where: {
        'input.message': {
          equals: 'from single task 2',
        },
      },
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('from single task 2')

    const allCompletedJobs = await payload.find({
      collection: 'payload-jobs',
      limit: 100,
      where: {
        completedAt: {
          exists: true,
        },
      },
    })

    expect(allCompletedJobs.totalDocs).toBe(1)
    expect((allCompletedJobs.docs[0]?.input as any).message).toBe('from single task 2')
  })

  it('can run sub-tasks', async () => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'subTask',
      input: {
        message: 'hello!',
      },
    })

    await payload.jobs.run({ silent: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs[0]?.title).toBe('hello!')
    expect(allSimples.docs[1]?.title).toBe('hello!')

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    expect(jobAfterRun?.log?.[0]?.taskID).toBe('create doc 1')
    //expect(jobAfterRun.log[0].parent.taskID).toBe('create two docs')
    // jobAfterRun.log[0].parent should not exist
    expect(jobAfterRun?.log?.[0]?.parent).toBeUndefined()

    expect(jobAfterRun?.log?.[1]?.taskID).toBe('create doc 2')
    //expect(jobAfterRun.log[1].parent.taskID).toBe('create two docs')
    expect(jobAfterRun?.log?.[1]?.parent).toBeUndefined()

    expect(jobAfterRun?.log?.[2]?.taskID).toBe('create two docs')
  })

  it('ensure successful sub-tasks are not retried', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'subTaskFails',
      input: {
        message: 'hello!',
      },
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples?.docs?.[0]?.title).toBe('hello!')

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // @ts-expect-error
    expect(jobAfterRun.input.amountTask2Retried).toBe(3)
    // @ts-expect-error
    expect(jobAfterRun.input.amountTask1Retried).toBe(0)
  })

  it('ensure jobs can be cancelled using payload.jobs.cancelByID', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'longRunning',
      input: {},
    })
    void payload.jobs.run({ silent: true }).catch((_ignored) => {})
    await new Promise((resolve) => setTimeout(resolve, 1000))

    // Should be in processing - ensure job is running
    const jobAfterRunProcessing = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      depth: 0,
    })
    expect(jobAfterRunProcessing.processing).toBe(true)

    // Should be in processing - cancel job
    await payload.jobs.cancelByID({
      id: job.id,
    })

    // Wait 4 seconds. This ensures that the job has enough time to finish
    // if it hadn't been cancelled. That way we can be sure that the job was
    // actually cancelled.
    await new Promise((resolve) => setTimeout(resolve, 4000))

    // Ensure job is not completed and cancelled
    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      depth: 0,
    })

    expect(Boolean(jobAfterRun.completedAt)).toBe(false)
    expect(jobAfterRun.hasError).toBe(true)
    // @ts-expect-error error is not typed
    expect(jobAfterRun.error?.cancelled).toBe(true)
    expect(jobAfterRun.processing).toBe(false)

    // Ensure job is not retried
    const runResponse = await payload.jobs.run({ silent: true })
    expect(runResponse.noJobsRemaining).toBe(true)
    expect(runResponse.jobStatus).toBeUndefined()
  })

  it('should cancel only the scheduled job with the exact input message', async () => {
    const message = "Editor's Café/UK"
    const waitUntil = new Date(Date.now() + 60_000)
    const job = await payload.jobs.queue({
      input: { message },
      task: 'CreateSimple',
      waitUntil,
    })
    const otherJob = await payload.jobs.queue({
      input: { message: `${message} 2` },
      task: 'CreateSimple',
      waitUntil,
    })

    const where: Where = {
      and: [{ taskSlug: { equals: 'CreateSimple' } }, { 'input.message': { equals: message } }],
    }
    const { totalDocs } = await payload.count({ collection: 'payload-jobs', where })
    expect(totalDocs).toBe(1)

    await payload.jobs.cancel({ where })

    const canceled = await payload.findByID({
      id: job.id,
      collection: 'payload-jobs',
    })
    const pending = await payload.findByID({
      id: otherJob.id,
      collection: 'payload-jobs',
    })
    expect(canceled.error).toMatchObject({ cancelled: true })
    expect(pending.hasError).toBe(false)
    expect(pending.waitUntil).toBe(waitUntil.toISOString())
  })

  it('ensure jobs can be cancelled using payload.jobs.cancel', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'longRunning',
      input: {},
    })
    void payload.jobs.run({ silent: true }).catch((_ignored) => {})
    await new Promise((resolve) => setTimeout(resolve, 1000))

    // Cancel all jobs
    await payload.jobs.cancel({
      where: {
        id: {
          exists: true,
        },
      },
    })

    // Wait 4 seconds. This ensures that the job has enough time to finish
    // if it hadn't been cancelled. That way we can be sure that the job was
    // actually cancelled.
    await new Promise((resolve) => setTimeout(resolve, 4000))

    // Ensure job is not completed and cancelled
    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      depth: 0,
    })

    expect(Boolean(jobAfterRun.completedAt)).toBe(false)
    expect(jobAfterRun.hasError).toBe(true)
    // @ts-expect-error error is not typed
    expect(jobAfterRun.error?.cancelled).toBe(true)
    expect(jobAfterRun.processing).toBe(false)
  })

  it('ensure jobs can cancel themselves by throwing a JobCancelledError in workflow handler', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    /**
     * First, verify that this job is retried if it simply failed
     */
    {
      const job = await payload.jobs.queue({
        workflow: 'selfCancel',
        input: {
          shouldCancel: false,
        },
      })
      const runResponse = await payload.jobs.run({ silent: true })
      expect(runResponse.remainingJobsFromQueried).toBe(1)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      // @ts-expect-error error is not typed
      expect(jobAfterRun.error?.message).toBe('Failed, not cancelled')
      expect(jobAfterRun.totalTried).toBe(1)
      expect(jobAfterRun.hasError).toBe(false)

      const runResponse2 = await payload.jobs.run({ silent: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(1)
      expect(runResponse2.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      expect(jobAfterRun2.totalTried).toBe(2)
      expect(jobAfterRun2.hasError).toBe(false)
    }

    /**
     * Cleanup
     */
    await payload.db.deleteMany({
      collection: 'payload-jobs',
      where: {
        id: {
          exists: true,
        },
      },
    })

    /**
     * Now, verify the behavior when the job is cancelled by throwing a JobCancelledError in workflow handler
     */
    {
      const job = await payload.jobs.queue({
        workflow: 'selfCancel',
        input: {
          shouldCancel: true,
        },
      })

      const runResponse = await payload.jobs.run({ silent: true })
      expect(runResponse.remainingJobsFromQueried).toBe(0)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error-reached-max-retries')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      expect(Boolean(jobAfterRun.completedAt)).toBe(false)
      expect(jobAfterRun.hasError).toBe(true)
      // @ts-expect-error error is not typed
      expect(jobAfterRun.error?.cancelled).toBe(true)
      expect(jobAfterRun.processing).toBe(false)

      // Run again to ensure the job is not retried
      const runResponse2 = await payload.jobs.run({ silent: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(0)
      expect(runResponse2.jobStatus).toBeUndefined()

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      expect(jobAfterRun2.totalTried).toBe(jobAfterRun.totalTried)
      expect(jobAfterRun2.hasError).toBe(true)
    }
  })

  it('ensure jobs can cancel themselves by throwing a JobCancelledError in task handler', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    /**
     * First, verify that this job is retried if it simply failed
     */
    {
      const job = await payload.jobs.queue({
        task: 'SelfCancel',
        input: {
          shouldCancel: false,
        },
      })
      const runResponse = await payload.jobs.run({ silent: true })
      expect(runResponse.remainingJobsFromQueried).toBe(1)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      expect(jobAfterRun.log?.length).toBe(1)
      expect(jobAfterRun?.log?.[0]?.error?.message).toBe('Failed, not cancelled')
      expect(jobAfterRun.totalTried).toBe(1)
      expect(jobAfterRun.hasError).toBe(false)

      const runResponse2 = await payload.jobs.run({ silent: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(1)
      expect(runResponse2.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      expect(jobAfterRun2.totalTried).toBe(2)
      expect(jobAfterRun2.hasError).toBe(false)
    }

    /**
     * Cleanup
     */
    await payload.db.deleteMany({
      collection: 'payload-jobs',
      where: {
        id: {
          exists: true,
        },
      },
    })

    /**
     * Now, verify the behavior when the job is cancelled by throwing a JobCancelledError in task handler
     */
    {
      const job = await payload.jobs.queue({
        task: 'SelfCancel',
        input: {
          shouldCancel: true,
        },
      })
      console.log('running job')

      const runResponse = await payload.jobs.run({ silent: true })
      console.log('runResponse', runResponse)
      expect(runResponse.remainingJobsFromQueried).toBe(0)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error-reached-max-retries')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      expect(Boolean(jobAfterRun.completedAt)).toBe(false)
      expect(jobAfterRun.hasError).toBe(true)
      // @ts-expect-error error is not typed
      expect(jobAfterRun.error?.cancelled).toBe(true)
      expect(jobAfterRun.processing).toBe(false)

      // Run again to ensure the job is not retried
      const runResponse2 = await payload.jobs.run({ silent: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(0)
      expect(runResponse2.jobStatus).toBeUndefined()

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
      })

      expect(jobAfterRun2.totalTried).toBe(jobAfterRun.totalTried)
      expect(jobAfterRun2.hasError).toBe(true)
    }
  })

  it('can tasks throw error', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      task: 'ThrowError',
      input: {},
    })

    await payload.jobs.run({ silent: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.log?.length).toBe(1)
    expect(jobAfterRun?.log?.[0]?.error?.message).toBe('failed')
    expect(jobAfterRun?.log?.[0]?.state).toBe('failed')
  })

  it('can tasks return error', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      task: 'ReturnError',
      input: {},
    })

    await payload.jobs.run({ silent: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.log?.length).toBe(1)
    expect(jobAfterRun?.log?.[0]?.error?.message).toBe('Task handler returned a failed state')
    expect(jobAfterRun?.log?.[0]?.state).toBe('failed')
  })

  it('can tasks return error with custom error message', async () => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      task: 'ReturnCustomError',
      input: {
        errorMessage: 'custom error message',
      },
    })

    await payload.jobs.run({ silent: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.log?.length).toBe(1)
    expect(jobAfterRun?.log?.[0]?.error?.message).toBe('custom error message')
    expect(jobAfterRun?.log?.[0]?.state).toBe('failed')
  })

  it('can reliably run workflows with parallel tasks', async () => {
    if (process.env.PAYLOAD_DATABASE === 'supabase') {
      // TODO: This test is flaky on supabase in CI, so we skip it for now
      return
    }
    const amount = 50
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'parallelTask',
      input: {
        amount,
      },
    })

    await payload.jobs.run({ silent: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // error can be defined while hasError is true, as hasError: true is only set if the job cannot retry anymore.
    expect(Boolean(jobAfterRun.error)).toBe(false)
    expect(jobAfterRun.hasError).toBe(false)
    expect(jobAfterRun.log?.length).toBe(amount)

    const simpleDocs = await payload.find({
      collection: 'simple',
      limit: amount,
      depth: 0,
    })
    expect(simpleDocs.docs).toHaveLength(amount)

    // Ensure all docs are created (= all tasks are run once)
    for (let i = 1; i <= simpleDocs.docs.length; i++) {
      const simpleDoc = simpleDocs.docs.find((doc) => doc.title === `parallel task ${i}`)
      const logEntry = jobAfterRun?.log?.find((log) => log.taskID === `parallel task ${i}`)
      expect(simpleDoc).toBeDefined()
      expect(logEntry).toBeDefined()
      expect((logEntry?.output as any)?.simpleID).toBe(simpleDoc?.id)
    }
  })

  it('can reliably run workflows with parallel tasks that complete immediately', async () => {
    const amount = 20
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'fastParallelTask',
      input: {
        amount,
      },
    })

    await payload.jobs.run({ silent: false })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
    })

    // error can be defined while hasError is true, as hasError: true is only set if the job cannot retry anymore.
    expect(Boolean(jobAfterRun.error)).toBe(false)
    expect(jobAfterRun.hasError).toBe(false)
    expect(jobAfterRun.log?.length).toBe(amount)
  })

  it('can create and autorun jobs', async () => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      queue: 'autorunSecond',
      input: {
        message: 'hello!',
      },
    })

    await waitUntilAutorunIsDone({
      payload,
      queue: 'autorunSecond',
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples?.docs?.[0]?.title).toBe('hello!')
  })

  describe('concurrency controls', () => {
    it('should store concurrencyKey when queuing jobs with concurrency config', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'resource-1',
        },
      })

      expect(job.concurrencyKey).toBe('exclusive:resource-1')
    })

    it('should not store concurrencyKey for workflows without concurrency config', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: {
          resourceId: 'resource-1',
        },
      })

      expect(job.concurrencyKey).toBeFalsy()
    })

    it('should run jobs with different concurrencyKeys in parallel', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue two jobs with different resourceIds (different concurrency keys)
      const job1 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'resource-A',
          delayMs: 200,
        },
      })

      const job2 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'resource-B',
          delayMs: 200,
        },
      })

      // Run jobs - they should run in parallel since they have different keys
      await payload.jobs.run({ silent: true, limit: 10 })

      // Both jobs should be completed
      const job1After = await payload.findByID({
        collection: 'payload-jobs',
        id: job1.id,
      })
      const job2After = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
      })

      expect(job1After.completedAt).toBeDefined()
      expect(job2After.completedAt).toBeDefined()
    })

    it('should run jobs with same concurrencyKey exclusively (one at a time)', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue two jobs with the SAME resourceId (same concurrency key)
      const job1 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
      })

      const job2 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
      })

      // Both jobs should have the same concurrency key
      expect(job1.concurrencyKey).toBe('exclusive:same-resource')
      expect(job2.concurrencyKey).toBe('exclusive:same-resource')

      // Run jobs with limit 10 - due to exclusive concurrency, only one should run
      await payload.jobs.run({ silent: true, limit: 10 })

      // Check job states - one should be complete, the other still pending
      const job1After = await payload.findByID({
        collection: 'payload-jobs',
        id: job1.id,
      })
      const job2After = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
      })

      // First job should be completed
      expect(job1After.completedAt).toBeDefined()
      // Second job should still be pending (not yet run due to exclusive lock)
      expect(job2After.completedAt).toBeFalsy()
      expect(job2After.processing).toBe(false)

      // Run jobs again - now the second job should complete
      await payload.jobs.run({ silent: true, limit: 10 })

      const job2Final = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
      })

      expect(job2Final.completedAt).toBeDefined()
    })

    it('should verify exclusive concurrency prevents race conditions', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue 3 jobs with the same concurrency key
      const jobs = await Promise.all([
        payload.jobs.queue({
          workflow: 'exclusiveConcurrency',
          input: { resourceId: 'race-test', delayMs: 50 },
        }),
        payload.jobs.queue({
          workflow: 'exclusiveConcurrency',
          input: { resourceId: 'race-test', delayMs: 50 },
        }),
        payload.jobs.queue({
          workflow: 'exclusiveConcurrency',
          input: { resourceId: 'race-test', delayMs: 50 },
        }),
      ])

      // Run with high limit - exclusive concurrency should still only run one at a time
      await payload.jobs.run({ silent: true, limit: 10 })

      // Count completed jobs - should be exactly 1
      const jobsAfterFirstRun = await Promise.all(
        jobs.map((job) =>
          payload.findByID({
            collection: 'payload-jobs',
            id: job.id,
          }),
        ),
      )

      const completedCount = jobsAfterFirstRun.filter((j) => j.completedAt).length
      expect(completedCount).toBe(1)

      // Run again - should complete another one
      await payload.jobs.run({ silent: true, limit: 10 })

      const jobsAfterSecondRun = await Promise.all(
        jobs.map((job) =>
          payload.findByID({
            collection: 'payload-jobs',
            id: job.id,
          }),
        ),
      )

      const completedCount2 = jobsAfterSecondRun.filter((j) => j.completedAt).length
      expect(completedCount2).toBe(2)

      // Run once more - all should be complete
      await payload.jobs.run({ silent: true, limit: 10 })

      const jobsAfterThirdRun = await Promise.all(
        jobs.map((job) =>
          payload.findByID({
            collection: 'payload-jobs',
            id: job.id,
          }),
        ),
      )

      const completedCount3 = jobsAfterThirdRun.filter((j) => j.completedAt).length
      expect(completedCount3).toBe(3)
    })

    it('should allow parallel execution for jobs without concurrency config', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue two jobs with the same resourceId but NO concurrency config
      const job1 = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
      })

      const job2 = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
      })

      // Neither should have a concurrency key
      expect(job1.concurrencyKey).toBeFalsy()
      expect(job2.concurrencyKey).toBeFalsy()

      // Run jobs - both should run in parallel since there's no concurrency control
      await payload.jobs.run({ silent: true, limit: 10 })

      // Both jobs should be completed
      const job1After = await payload.findByID({
        collection: 'payload-jobs',
        id: job1.id,
      })
      const job2After = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
      })

      expect(job1After.completedAt).toBeDefined()
      expect(job2After.completedAt).toBeDefined()
    })

    it('should handle mixed scenario: concurrent and non-concurrent jobs together', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue jobs: 2 with same concurrency key, 1 with different key, 1 without concurrency
      const concurrentJob1 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'shared-key', delayMs: 50 },
      })

      const concurrentJob2 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'shared-key', delayMs: 50 },
      })

      const differentKeyJob = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'different-key', delayMs: 50 },
      })

      const noConcurrencyJob = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: { resourceId: 'any', delayMs: 50 },
      })

      // Run all jobs
      await payload.jobs.run({ silent: true, limit: 10 })

      const results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: concurrentJob1.id }),
        payload.findByID({ collection: 'payload-jobs', id: concurrentJob2.id }),
        payload.findByID({ collection: 'payload-jobs', id: differentKeyJob.id }),
        payload.findByID({ collection: 'payload-jobs', id: noConcurrencyJob.id }),
      ])

      // concurrentJob1 should complete (first with shared-key)
      expect(results[0].completedAt).toBeDefined()
      // concurrentJob2 should NOT complete (blocked by concurrentJob1)
      expect(results[1].completedAt).toBeFalsy()
      // differentKeyJob should complete (different concurrency key)
      expect(results[2].completedAt).toBeDefined()
      // noConcurrencyJob should complete (no concurrency restrictions)
      expect(results[3].completedAt).toBeDefined()

      // Run again to complete the blocked job
      await payload.jobs.run({ silent: true, limit: 10 })

      const concurrentJob2After = await payload.findByID({
        collection: 'payload-jobs',
        id: concurrentJob2.id,
      })
      expect(concurrentJob2After.completedAt).toBeDefined()
    })

    it('should preserve FIFO order for jobs with same concurrencyKey', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue 3 jobs with same key in specific order
      const jobA = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'fifo-test', delayMs: 10 },
      })
      await wait(10) // Small delay to ensure different createdAt

      const jobB = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'fifo-test', delayMs: 10 },
      })
      await wait(10)

      const jobC = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'fifo-test', delayMs: 10 },
      })

      // Run first cycle - jobA should complete
      await payload.jobs.run({ silent: true, limit: 10 })

      let results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeFalsy() // B waiting
      expect(results[2].completedAt).toBeFalsy() // C waiting

      // Run second cycle - jobB should complete (not C)
      await payload.jobs.run({ silent: true, limit: 10 })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeFalsy() // C still waiting

      // Run third cycle - jobC should complete
      await payload.jobs.run({ silent: true, limit: 10 })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeDefined() // C completed
    })

    it('should preserve LIFO order when processingOrder is set to -createdAt', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue 3 jobs with same key in specific order
      const jobA = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'lifo-test', delayMs: 10 },
        queue: 'lifo',
      })
      await wait(10) // Small delay to ensure different createdAt

      const jobB = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'lifo-test', delayMs: 10 },
        queue: 'lifo',
      })
      await wait(10)

      const jobC = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'lifo-test', delayMs: 10 },
        queue: 'lifo',
      })

      // Run first cycle with LIFO order - jobC (newest) should complete
      await payload.jobs.run({ silent: true, limit: 10, queue: 'lifo' })

      let results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id }),
      ])

      expect(results[0].completedAt).toBeFalsy() // A waiting
      expect(results[1].completedAt).toBeFalsy() // B waiting
      expect(results[2].completedAt).toBeDefined() // C completed (newest)

      // Run second cycle - jobB should complete (not A)
      await payload.jobs.run({ silent: true, limit: 10, queue: 'lifo' })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id }),
      ])

      expect(results[0].completedAt).toBeFalsy() // A still waiting
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeDefined() // C completed

      // Run third cycle - jobA should complete
      await payload.jobs.run({ silent: true, limit: 10, queue: 'lifo' })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeDefined() // C completed
    })

    it('should block new pending jobs when a job with same key is already running', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue and start running a long job
      await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'running-test', delayMs: 500 },
      })

      // Start the job running (don't await completion)
      const runPromise = payload.jobs.run({ silent: true, limit: 1 })

      // Wait a bit for the job to start processing
      await wait(50)

      // Queue another job with the same key while first is running
      const pendingJob = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'running-test', delayMs: 50 },
      })

      // Try to run the pending job - should be blocked
      await payload.jobs.run({ silent: true, limit: 10 })

      // Check that pendingJob didn't complete (runningJob still processing)
      const pendingJobStatus = await payload.findByID({
        collection: 'payload-jobs',
        id: pendingJob.id,
      })

      expect(pendingJobStatus.completedAt).toBeFalsy()
      expect(pendingJobStatus.processing).toBe(false)

      // Wait for original job to complete
      await runPromise

      // Now run again - pendingJob should complete
      await payload.jobs.run({ silent: true, limit: 10 })

      const pendingJobFinal = await payload.findByID({
        collection: 'payload-jobs',
        id: pendingJob.id,
      })

      expect(pendingJobFinal.completedAt).toBeDefined()
    })

    it('should pass queue name to concurrency key function for queue-specific concurrency', async () => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue jobs to different queues with same resource ID
      // Using queueSpecificConcurrency workflow which includes queue in the key
      const defaultQueueJob = await payload.jobs.queue({
        workflow: 'queueSpecificConcurrency',
        input: { resourceId: 'queue-test', delayMs: 100 },
        // default queue
      })

      const lifoQueueJob = await payload.jobs.queue({
        workflow: 'queueSpecificConcurrency',
        input: { resourceId: 'queue-test', delayMs: 100 },
        queue: 'lifo',
      })

      // Jobs should have different concurrency keys because they include the queue name
      expect(defaultQueueJob.concurrencyKey).toBe('default:exclusive:queue-test')
      expect(lifoQueueJob.concurrencyKey).toBe('lifo:exclusive:queue-test')

      // Both should run in parallel since they have different keys
      await Promise.all([
        payload.jobs.run({ silent: true, limit: 10, queue: 'default' }),
        payload.jobs.run({ silent: true, limit: 10, queue: 'lifo' }),
      ])

      const results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: defaultQueueJob.id }),
        payload.findByID({ collection: 'payload-jobs', id: lifoQueueJob.id }),
      ])

      // Both should complete because they have different concurrency keys
      expect(results[0].completedAt).toBeDefined()
      expect(results[1].completedAt).toBeDefined()
    })

    describe('supersedes', () => {
      it('should delete older pending jobs when supersedes is enabled', async () => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue 3 jobs with same key - newer ones should supersede older pending ones
        const jobA = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-test', delayMs: 10 },
        })

        const jobB = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-test', delayMs: 10 },
        })

        const jobC = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-test', delayMs: 10 },
        })

        // Job A and B should have been deleted when C was queued
        const jobAAfter = await payload
          .findByID({
            collection: 'payload-jobs',
            id: jobA.id,
          })
          .catch(() => null)

        const jobBAfter = await payload
          .findByID({
            collection: 'payload-jobs',
            id: jobB.id,
          })
          .catch(() => null)

        const jobCAfter = await payload.findByID({
          collection: 'payload-jobs',
          id: jobC.id,
        })

        // A and B should be deleted
        expect(jobAAfter).toBeNull()
        expect(jobBAfter).toBeNull()
        // C should still exist
        expect(jobCAfter).not.toBeNull()
        expect(jobCAfter.concurrencyKey).toBe('supersedes:supersedes-test')
      })

      it('should not delete running jobs when supersedes is enabled', async () => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue and start running a job
        const runningJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-running-test', delayMs: 500 },
        })

        // Start the job running (don't await completion)
        const runPromise = payload.jobs.run({ silent: true, limit: 1 })

        // Wait for job to start processing
        await wait(50)

        // Queue another job with same key while first is running
        const newJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-running-test', delayMs: 10 },
        })

        // The running job should NOT be deleted
        const runningJobAfter = await payload.findByID({
          collection: 'payload-jobs',
          id: runningJob.id,
        })

        expect(runningJobAfter).not.toBeNull()
        expect(runningJobAfter.processing).toBe(true)

        // The new job should exist
        const newJobAfter = await payload.findByID({
          collection: 'payload-jobs',
          id: newJob.id,
        })

        expect(newJobAfter).not.toBeNull()

        // Wait for running job to complete
        await runPromise

        // Now run the new job
        await payload.jobs.run({ silent: true, limit: 10 })

        const finalResults = await Promise.all([
          payload.findByID({ collection: 'payload-jobs', id: runningJob.id }),
          payload.findByID({ collection: 'payload-jobs', id: newJob.id }),
        ])

        // Both should have completed
        expect(finalResults[0].completedAt).toBeDefined()
        expect(finalResults[1].completedAt).toBeDefined()
      })

      it('should handle supersedes with multiple sequential queues', async () => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue jobs sequentially - each new job should delete previous pending ones
        const job1 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
        })

        const job2 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
        })

        const job3 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
        })

        const job4 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
        })

        const job5 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
        })

        // Count how many jobs still exist
        const jobs = [job1, job2, job3, job4, job5]
        let existingCount = 0
        let lastExistingJob = null

        for (const job of jobs) {
          const result = await payload
            .findByID({
              collection: 'payload-jobs',
              id: job.id,
            })
            .catch(() => null)

          if (result) {
            existingCount++
            lastExistingJob = result
          }
        }

        // Only one job should remain (the last one queued won due to supersedes)
        expect(existingCount).toBe(1)
        expect(lastExistingJob).not.toBeNull()
        expect(lastExistingJob.id).toBe(job5.id) // Last job should be the survivor

        // Run it to completion
        await payload.jobs.run({ silent: true, limit: 10 })

        const finalJob = await payload.findByID({
          collection: 'payload-jobs',
          id: lastExistingJob.id,
        })

        expect(finalJob.completedAt).toBeDefined()
      })

      it('should supersede middle job when one is running and another queued', async () => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue and start running first job
        const runningJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'middle-test', delayMs: 300 },
        })

        // Start job A running (don't await)
        const runPromise = payload.jobs.run({ silent: true, limit: 1 })

        // Wait for job to start
        await wait(50)

        // Queue second job while first is running
        const middleJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'middle-test', delayMs: 10 },
        })

        // Queue third job - should delete middleJob
        const latestJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'middle-test', delayMs: 10 },
        })

        // Check states immediately after queuing
        const runningJobCheck = await payload.findByID({
          collection: 'payload-jobs',
          id: runningJob.id,
        })

        const middleJobCheck = await payload
          .findByID({
            collection: 'payload-jobs',
            id: middleJob.id,
          })
          .catch(() => null)

        const latestJobCheck = await payload.findByID({
          collection: 'payload-jobs',
          id: latestJob.id,
        })

        // Running job should still exist and be processing
        expect(runningJobCheck.processing).toBe(true)
        // Middle job should be deleted (superseded)
        expect(middleJobCheck).toBeNull()
        // Latest job should exist and be pending
        expect(latestJobCheck).not.toBeNull()
        expect(latestJobCheck.processing).toBe(false)

        // Wait for running job to complete
        await runPromise

        // Run again to process the latest job
        await payload.jobs.run({ silent: true, limit: 10 })

        const finalResults = await Promise.all([
          payload.findByID({ collection: 'payload-jobs', id: runningJob.id }),
          payload.findByID({ collection: 'payload-jobs', id: latestJob.id }),
        ])

        // Both running and latest jobs should complete
        expect(finalResults[0].completedAt).toBeDefined()
        expect(finalResults[1].completedAt).toBeDefined()

        // Verify middle job is still deleted
        const middleJobFinal = await payload
          .findByID({
            collection: 'payload-jobs',
            id: middleJob.id,
          })
          .catch(() => null)

        expect(middleJobFinal).toBeNull()
      })
    })
  })

  describe('cron recovery', () => {
    it('should recover cron after a transient DB error in jobs.run', async () => {
      // --- Step 1: Verify cron works normally ---

      _internal_jobSystemGlobals.shouldAutoRun = false

      await payload.jobs.queue({
        task: 'CreateSimple',
        input: { message: 'baseline-job' },
        queue: 'autorunSecond',
      })

      _internal_jobSystemGlobals.shouldAutoRun = true
      await wait(2500)

      const baselineDocs = await payload.find({
        collection: 'simple',
        where: { title: { equals: 'baseline-job' } },
      })
      expect(baselineDocs.totalDocs).toBe(1)

      // --- Step 2: Inject a transient DB failure ---

      _internal_jobSystemGlobals.shouldAutoRun = false
      await wait(1500)

      const originalUpdateJobs = payload.db.updateJobs.bind(payload.db)
      let failureCount = 0
      payload.db.updateJobs = async (args) => {
        failureCount++
        if (failureCount <= 1) {
          throw new Error('My Error')
        }
        return originalUpdateJobs(args)
      }

      await payload.jobs.queue({
        task: 'CreateSimple',
        input: { message: 'during-failure' },
        queue: 'autorunSecond',
      })

      // Enable autorun — first cron tick will fail, but handler is wrapped in try/catch
      _internal_jobSystemGlobals.shouldAutoRun = true
      await wait(2500)

      // --- Step 3: Restore DB and queue another job ---

      payload.db.updateJobs = originalUpdateJobs

      await payload.jobs.queue({
        task: 'CreateSimple',
        input: { message: 'after-recovery' },
        queue: 'autorunSecond',
      })

      // Wait for cron to pick up the new job on subsequent ticks
      await wait(3000)

      // --- Step 4: Verify recovery ---

      const afterRecoveryDocs = await payload.find({
        collection: 'simple',
        where: { title: { equals: 'after-recovery' } },
      })
      expect(afterRecoveryDocs.totalDocs).toBe(1)

      // The cron's blocking flag should NOT be stuck
      const cronInstance = payload.crons[0] as any
      expect(cronInstance._states.blocking).toBe(false)
    })
  })
})
