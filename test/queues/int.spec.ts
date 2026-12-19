import type { Where } from 'payload'

import { spawn } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import path from 'path'
import {
  _internal_jobSystemGlobals,
  _internal_resetJobSystemGlobals,
  createPayloadRequest,
  Forbidden,
  type JobTaskStatus,
  type Payload,
  type User,
} from 'payload'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { setParallelJobBarrier, waitUntilAutorunIsDone } from './utilities.js'

const { email, password } = devUser
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

_internal_jobSystemGlobals.shouldAutoRun = false
_internal_jobSystemGlobals.shouldAutoSchedule = false

test.suite('Queues - Payload', { config: './config.ts' }, () => {
  let processingLeaseDefaults: {
    duration: number
    safetyBuffer: number
  }
  let token: string
  let user: User

  test.beforeEach(({ payload }) => {
    processingLeaseDefaults = { ...payload.config.jobs.processingLease }
  })

  test.afterAll(async () => {
    // Ensure no new crons are scheduled
    _internal_jobSystemGlobals.shouldAutoRun = false
    _internal_jobSystemGlobals.shouldAutoSchedule = false
    // Wait 3 seconds to ensure all currently-running crons are done. If we shut down the db while a function is running, it can cause issues
    // Cron function runs may persist after a test has finished
    await wait(3000)
    _internal_resetJobSystemGlobals()
  })

  test.afterEach(({ payload }) => {
    _internal_jobSystemGlobals.shouldAutoRun = false
    _internal_jobSystemGlobals.shouldAutoSchedule = false
    Object.assign(payload.config.jobs.processingLease, processingLeaseDefaults)
  })

  test.beforeEach(async ({ payload, restClient }) => {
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

  test.describe('default config', () => {
    test('should always add the jobs stats global and job metadata field', ({ payload }) => {
      const jobsCollection = payload.config.collections.find(({ slug }) => slug === 'payload-jobs')
      const jobsStatsGlobal = payload.config.globals.find(
        ({ slug }) => slug === 'payload-jobs-stats',
      )
      const metaField = jobsCollection?.fields.find(
        (field) => 'name' in field && field.name === 'meta',
      )

      expect(jobsStatsGlobal).toBeDefined()
      expect(metaField).toBeDefined()
    })

    test('should not inject authorship fields into the internal jobs global or collection', ({
      payload,
    }) => {
      const jobsCollection = payload.config.collections.find(({ slug }) => slug === 'payload-jobs')
      const jobsStatsGlobal = payload.config.globals.find(
        ({ slug }) => slug === 'payload-jobs-stats',
      )

      expect(jobsCollection).toBeDefined()
      expect(jobsStatsGlobal).toBeDefined()

      for (const fields of [jobsCollection!.fields, jobsStatsGlobal!.fields]) {
        const names = fields.filter((f) => 'name' in f).map((f) => (f as { name: string }).name)
        expect(names).not.toContain('createdBy')
        expect(names).not.toContain('updatedBy')
      }
    })
  })

  test.describe('access control', () => {
    test('should restrict job statistics reads for admin users', async ({ payload }) => {
      expect(user.collection).toBe(payload.config.admin.user)
      await expect(
        payload.findGlobal({ slug: 'payload-jobs-stats', overrideAccess: false, user }),
      ).rejects.toThrow(Forbidden)
    })

    test('should restrict job statistics updates for admin users', async ({ payload }) => {
      expect(user.collection).toBe(payload.config.admin.user)
      await expect(
        payload.updateGlobal({
          slug: 'payload-jobs-stats',
          data: { stats: {} },
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow(Forbidden)
    })

    test('should deny raw job creation when access control is enabled', async ({ payload }) => {
      const req = await createPayloadRequest({ payload, user })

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

    test('should deny raw job reads when access control is enabled', async ({ payload }) => {
      const req = await createPayloadRequest({ payload, user })
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'protected job',
        },
        overrideAccess: true,
      })

      await expect(
        payload.findByID({
          collection: 'payload-jobs',
          id: job.id,
          overrideAccess: false,
          req,
        }),
      ).rejects.toThrow()
    })

    test('should deny raw job updates when access control is enabled', async ({ payload }) => {
      const req = await createPayloadRequest({ payload, user })
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'protected job',
        },
        overrideAccess: true,
      })

      await expect(
        payload.update({
          collection: 'payload-jobs',
          id: job.id,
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
        collection: 'payload-jobs',
        overrideAccess: true,
        id: job.id,
      })

      expect(unchangedJob.input).toEqual({ message: 'protected job' })
    })

    test('should deny raw job deletion when access control is enabled', async ({ payload }) => {
      const req = await createPayloadRequest({ payload, user })
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'protected job',
        },
        overrideAccess: true,
      })

      await expect(
        payload.delete({
          collection: 'payload-jobs',
          id: job.id,
          overrideAccess: false,
          req,
        }),
      ).rejects.toThrow()

      const unchangedJob = await payload.findByID({
        collection: 'payload-jobs',
        overrideAccess: true,
        id: job.id,
      })

      expect(unchangedJob.id).toBe(job.id)
    })

    test('will run access control on jobs runner run endpoint', async ({ restClient }) => {
      const response = await restClient.GET('/payload-jobs/run?silent=true', {
        headers: {
          // Authorization: `JWT ${token}`,
        },
      }) // Needs to be a rest call to test auth
      expect(response.status).toBe(401)
    })
    test('will return 200 from jobs runner', async ({ restClient }) => {
      const response = await restClient.GET('/payload-jobs/run?silent=true', {
        headers: {
          Authorization: `JWT ${token}`,
        },
      }) // Needs to be a rest call to test auth

      expect(response.status).toBe(200)
    })

    test('will accept cookie auth on jobs runner from a same-origin request', async ({
      restClient,
    }) => {
      const response = await restClient.GET('/payload-jobs/run?silent=true', {
        headers: {
          Cookie: `payload-token=${token}`,
          'Sec-Fetch-Site': 'same-origin',
        },
      })

      expect(response.status).toBe(200)
    })

    for (const path of ['/payload-jobs/run?silent=true', '/payload-jobs/handle-schedules']) {
      test(`will reject cookie auth on ${path} from a cross-site navigation`, async ({
        restClient,
      }) => {
        const response = await restClient.GET(path, {
          headers: {
            Cookie: `payload-token=${token}`,
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'cross-site',
          },
        })

        expect(response.status).toBe(401)
      })
    }

    test('should fail access control on local api .queue by default', async ({ payload }) => {
      await expect(
        payload.jobs.queue({
          task: 'CreateSimple',
          input: {
            message: 'from single task',
          },
        }),
      ).rejects.toThrow(Forbidden)
    })

    test('will pass access control on local api .queue when passing overrideAccess: false', async ({
      payload,
    }) => {
      const req = await createPayloadRequest({ payload, user })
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

    test('should fail access control on local api .run by default', async ({ payload }) => {
      await expect(payload.jobs.run()).rejects.toThrow(Forbidden)
    })

    test('will pass access control on local api .run when passing overrideAccess: false', async ({
      payload,
    }) => {
      const req = await createPayloadRequest({ payload, user })
      const result = await payload.jobs.run({
        overrideAccess: false,
        req,
      })

      expect(result).toBeDefined()
    })

    test('should fail access control on local api .runByID by default', async ({ payload }) => {
      await expect(
        payload.jobs.runByID({
          id: '1',
        }),
      ).rejects.toThrow(Forbidden)
    })

    test('will pass access control on local api .runByID when passing overrideAccess: false', async ({
      payload,
    }) => {
      const req = await createPayloadRequest({ payload, user })

      // Queue a job first so we have a valid ID
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })

      const result = await payload.jobs.runByID({
        id: job.id,
        overrideAccess: false,
        req,
        silent: true,
      })

      expect(result).toBeDefined()
    })

    test('should fail access control on local api .cancel by default', async ({ payload }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })

      await expect(
        payload.jobs.cancel({
          where: {
            id: {
              equals: job.id,
            },
          },
        }),
      ).rejects.toThrow(Forbidden)

      // Verify the job was NOT cancelled
      const jobAfterCancel = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        overrideAccess: true,
      })

      expect(jobAfterCancel.hasError).toBe(false)
      // @ts-expect-error error is not typed
      expect(jobAfterCancel.error?.cancelled).toBeUndefined()
    })

    test('will pass access control on local api .cancel when passing overrideAccess: false', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const req = await createPayloadRequest({ payload, user })

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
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
        overrideAccess: true,
      })

      expect(jobAfterCancel.hasError).toBe(true)
      // @ts-expect-error error is not typed
      expect(jobAfterCancel.error?.cancelled).toBe(true)
    })

    test('should fail access control on local api .cancelByID by default', async ({ payload }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })

      await expect(
        payload.jobs.cancelByID({
          id: job.id,
        }),
      ).rejects.toThrow(Forbidden)

      // Verify the job was NOT cancelled
      const jobAfterCancel = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        overrideAccess: true,
      })

      expect(jobAfterCancel.hasError).toBe(false)
      // @ts-expect-error error is not typed
      expect(jobAfterCancel.error?.cancelled).toBeUndefined()
    })

    test('will pass access control on local api .cancelByID when passing overrideAccess: false', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const req = await createPayloadRequest({ payload, user })

      // Queue a job without running it
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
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
        overrideAccess: true,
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
  test('can create and update new jobs', async ({ payload }) => {
    const job = await payload.create({
      collection: 'payload-jobs',
      data: {
        input: {
          message: '1',
        },
      },
      overrideAccess: true,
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
      overrideAccess: true,
    })
    // @ts-expect-error
    expect(updatedJob.input.message).toBe('2')
  })

  test('can create new jobs', async ({ payload }) => {
    const newPost = await payload.create({
      collection: 'posts',
      data: {
        title: 'my post',
      },
      overrideAccess: true,
    })

    const retrievedPost = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
      overrideAccess: true,
    })

    expect(retrievedPost.jobStep1Ran).toBeFalsy()
    expect(retrievedPost.jobStep2Ran).toBeFalsy()

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const postAfterJobs = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
      overrideAccess: true,
    })

    expect(postAfterJobs.jobStep1Ran).toBe('hello')
    expect(postAfterJobs.jobStep2Ran).toBe('hellohellohellohello')
  })

  test('can create new JSON-workflow jobs', async ({ payload }) => {
    const newPost = await payload.create({
      collection: 'posts',
      data: {
        title: 'my post',
      },
      context: {
        useJSONWorkflow: true,
      },
      overrideAccess: true,
    })

    const retrievedPost = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
      overrideAccess: true,
    })

    expect(retrievedPost.jobStep1Ran).toBeFalsy()
    expect(retrievedPost.jobStep2Ran).toBeFalsy()

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const postAfterJobs = await payload.findByID({
      collection: 'posts',
      id: newPost.id,
      overrideAccess: true,
    })

    expect(postAfterJobs.jobStep1Ran).toBe('hello')
    expect(postAfterJobs.jobStep2Ran).toBe('hellohellohellohello')
  })

  test('ensure job retrying works', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'retriesTest',
      queue: 'default',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(3)
  })

  test('ensure workflow-level retries are respected', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'retriesWorkflowLevelTest',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(2)
  })

  test('ensure workflows dont limit retries if no retries property is set', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowNoRetriesSet',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(3)
  })

  test('ensure workflows dont retry if retries set to 0, even if individual tasks have retries > 0 set', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowRetries0',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(0)
  })

  test('ensure workflows dont retry if neither workflows nor tasks have retries set', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowAndTasksRetriesUndefined',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(0)
  })

  test('ensure workflows retry if workflows have retries set and tasks do not have retries set, due to tasks inheriting workflow retries', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowRetries2TasksRetriesUndefined',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(2)
  })

  test('ensure workflows do not retry if workflows have retries set and tasks have retries set to 0', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'workflowRetries2TasksRetries0',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(0)
  })

  // Task rollbacks are not supported in the current version of Payload. This test will be re-enabled when task rollbacks are supported once we figure out the transaction issues
  test.skip('ensure failed tasks are rolled back via transactions', async ({ payload }) => {
    const job = await payload.jobs.queue({
      workflow: 'retriesRollbackTest',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1) // Failure happens after task creates a simple document, but still within the task => any document creation should be rolled back

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error amountRetried is new arbitrary data and not in the type
    expect(jobAfterRun.input.amountRetried).toBe(4)
  })

  test('ensure backoff strategy of task is respected', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'retriesBackoffTest',
      input: {
        message: 'hello',
      },
      overrideAccess: true,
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
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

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
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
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

  test('should run a job only once when multiple workers poll the same queue', async ({
    payload,
  }) => {
    _internal_jobSystemGlobals.shouldAutoRun = false
    payload.config.jobs.deleteJobOnComplete = false

    const message = 'run once with multiple workers'
    const job = await payload.jobs.queue({
      input: {
        message,
      },
      queue: 'multi-worker',
      task: 'CreateSimple',
      overrideAccess: true,
    })

    const workerCount = 10
    const results = await Promise.all(
      Array.from({ length: workerCount }, () =>
        payload.jobs.run({
          queue: 'multi-worker',
          silent: true,
          limit: 1,
          overrideAccess: true,
        }),
      ),
    )

    const createdDocuments = await payload.find({
      collection: 'simple',
      where: {
        title: {
          equals: message,
        },
      },
      overrideAccess: true,
    })
    expect(createdDocuments.totalDocs).toBe(1)

    const workersThatRanTheJob = results.filter((result) => result.jobStatus?.[job.id])
    expect(workersThatRanTheJob).toHaveLength(1)
  })

  test('should run a job only once when multiple workers run the same job by ID', async ({
    payload,
  }) => {
    _internal_jobSystemGlobals.shouldAutoRun = false
    payload.config.jobs.deleteJobOnComplete = false

    const message = 'run once by ID with multiple workers'
    const job = await payload.jobs.queue({
      input: {
        message,
      },
      task: 'CreateSimple',
      overrideAccess: true,
    })

    const workerCount = 10
    const results = await Promise.all(
      Array.from({ length: workerCount }, () =>
        payload.jobs.runByID({
          id: job.id,
          silent: true,
          overrideAccess: true,
        }),
      ),
    )

    const createdDocuments = await payload.find({
      collection: 'simple',
      where: {
        title: {
          equals: message,
        },
      },
      overrideAccess: true,
    })
    expect(createdDocuments.totalDocs).toBe(1)

    const workersThatRanTheJob = results.filter((result) => result.jobStatus?.[job.id])
    expect(workersThatRanTheJob).toHaveLength(1)
  })

  test('ensure jobs run in FIFO order by default', async ({ payload }) => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 1',
      },
      overrideAccess: true,
    })

    await new Promise((resolve) => setTimeout(resolve, 100))

    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 2',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({
      sequential: true,
      silent: true,
      overrideAccess: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      sort: 'createdAt',
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs?.[0]?.title).toBe('task 1')
    expect(allSimples.docs?.[1]?.title).toBe('task 2')
  })

  test('ensure jobs can run LIFO if processingOrder is passed', async ({ payload }) => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 1',
      },
      overrideAccess: true,
    })

    await new Promise((resolve) => setTimeout(resolve, 100))

    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      input: {
        message: 'task 2',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({
      sequential: true,
      silent: true,
      processingOrder: '-createdAt',
      overrideAccess: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      sort: 'createdAt',
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs?.[0]?.title).toBe('task 2')
    expect(allSimples.docs?.[1]?.title).toBe('task 1')
  })

  test('ensure job config processingOrder using queues object is respected', async ({
    payload,
  }) => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      queue: 'lifo',
      input: {
        message: 'task 1',
      },
      overrideAccess: true,
    })

    await new Promise((resolve) => setTimeout(resolve, 100))

    await payload.jobs.queue({
      workflow: 'inlineTaskTestDelayed',
      queue: 'lifo',
      input: {
        message: 'task 2',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({
      sequential: true,
      silent: true,
      queue: 'lifo',
      overrideAccess: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      sort: 'createdAt',
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs?.[0]?.title).toBe('task 2')
    expect(allSimples.docs?.[1]?.title).toBe('task 1')
  })

  test('can create new inline jobs', async ({ payload }) => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      input: {
        message: 'hello!',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('hello!')
  })

  test('should respect deleteJobOnComplete true default configuration', async ({ payload }) => {
    const { id } = await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      input: {
        message: 'deleteJobOnComplete test',
      },
      overrideAccess: true,
    })

    const before = await payload.findByID({
      collection: 'payload-jobs',
      id,
      disableErrors: true,
      overrideAccess: true,
    })
    expect(before?.id).toBe(id)

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const after = await payload.findByID({
      collection: 'payload-jobs',
      id,
      disableErrors: true,
      overrideAccess: true,
    })
    expect(after).toBeNull()
  })

  test('should not delete failed jobs if deleteJobOnComplete is true', async ({ payload }) => {
    const { id } = await payload.jobs.queue({
      workflow: 'failsImmediately',
      input: {},
      overrideAccess: true,
    })

    const before = await payload.findByID({
      collection: 'payload-jobs',
      id,
      disableErrors: true,
      overrideAccess: true,
    })
    expect(before?.id).toBe(id)

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const after = await payload.findByID({
      collection: 'payload-jobs',
      id,
      disableErrors: true,
      overrideAccess: true,
    })
    expect(after?.id).toBe(id)
    expect(after?.processingUntil).toBeFalsy()
    expect(after?.processingToken).toBeFalsy()
  })

  test('should respect deleteJobOnComplete false configuration', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const { id } = await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      input: {
        message: 'hello!',
      },
      overrideAccess: true,
    })

    const before = await payload.findByID({
      collection: 'payload-jobs',
      id,
      disableErrors: true,
      overrideAccess: true,
    })
    expect(before?.id).toBe(id)

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const after = await payload.findByID({
      collection: 'payload-jobs',
      id,
      disableErrors: true,
      overrideAccess: true,
    })
    expect(after?.id).toBe(id)
    expect(after?.processingUntil).toBeFalsy()
    expect(after?.processingToken).toBeFalsy()
  })

  test('can queue single tasks', async ({ payload }) => {
    await payload.jobs.queue({
      task: 'CreateSimple',
      input: {
        message: 'from single task',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('from single task')
  })

  test.describe('when a queued task slug is no longer registered in config', () => {
    let originalTasks: Payload['config']['jobs']['tasks']

    test.beforeEach(({ payload }) => {
      originalTasks = payload.config.jobs.tasks
    })

    test.afterEach(({ payload }) => {
      payload.config.jobs.tasks = originalTasks
    })

    test('should permanently fail the job after one attempt instead of retrying forever', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'queued before task removal',
        },
        overrideAccess: true,
      })

      // Simulate a deploy that removed the 'CreateSimple' task from config
      payload.config.jobs.tasks = originalTasks!.filter((t) => t.slug !== 'CreateSimple')

      await payload.jobs.run({ silent: true, overrideAccess: true })

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        overrideAccess: true,
      })

      expect(jobAfterRun.hasError).toBe(true)
      expect(jobAfterRun.processingUntil).toBeFalsy()
      expect(jobAfterRun.totalTried).toBe(1)
    })

    test('should permanently fail when a workflow handler calls a task that has been removed', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        workflow: 'workflowNoRetriesSet',
        input: {
          message: 'queued before referenced task removal',
        },
        overrideAccess: true,
      })

      payload.config.jobs.tasks = originalTasks!.filter((t) => t.slug !== 'CreateSimple')

      await payload.jobs.run({ silent: true, overrideAccess: true })

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        overrideAccess: true,
      })

      expect(jobAfterRun.hasError).toBe(true)
      expect(jobAfterRun.processingUntil).toBeFalsy()
      expect(jobAfterRun.totalTried).toBe(1)
    })
  })

  test('should not retry a workflow with no retries configured when its handler throws', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'throwsInHandlerNoRetries',
      input: {},
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.processingUntil).toBeFalsy()
    expect(jobAfterRun.totalTried).toBe(1)
  })

  test('should retry a workflow with retries=1 exactly once when its handler throws', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'throwsInHandlerRetries1',
      input: {},
      overrideAccess: true,
    })

    let hasJobsRemaining = true
    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })
      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // Initial attempt + 1 retry = 2. Once hasError is true the queue stops picking it up,
    // so the loop naturally bounds at exactly 2 attempts.
    expect(jobAfterRun.totalTried).toBe(2)
    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.processingUntil).toBeFalsy()
  })

  test.describe('worker recovery', () => {
    // The child process can share the file-backed SQLite test database.
    test.options(
      'should recover a job after its worker process is killed',
      { db: (type) => type.startsWith('sqlite') },
      async ({ payload }) => {
        _internal_jobSystemGlobals.shouldAutoRun = false
        payload.config.jobs.deleteJobOnComplete = false

        const postTitle = 'created after a worker process crash'
        const job = await payload.jobs.queue({
          input: {
            postTitle,
          },
          workflow: 'longRunning',
          overrideAccess: true,
        })

        const worker = spawn(
          process.execPath,
          [
            '--no-deprecation',
            '--import',
            '@swc-node/register/esm-register',
            path.resolve(dirname, 'crashWorker.ts'),
            JSON.stringify(job.id),
          ],
          {
            cwd: path.resolve(dirname, '../..'),
            env: {
              ...process.env,
              CRASH_WORKER_LEASE_DURATION: '1000',
              CRASH_WORKER_LEASE_SAFETY_BUFFER: '100',
              PAYLOAD_DROP_DATABASE: 'false',
            },
            stdio: ['ignore', 'ignore', 'pipe'],
          },
        )

        let workerErrorOutput = ''

        worker.stderr.on('data', (data) => {
          workerErrorOutput += data.toString()
        })

        const workerExit = new Promise<{
          code: null | number
          signal: NodeJS.Signals | null
        }>((resolve) => {
          worker.once('exit', (code, signal) => {
            resolve({ code, signal })
          })
        })

        try {
          let processingUntil: null | string | undefined

          for (let attempt = 0; attempt < 200 && !processingUntil; attempt += 1) {
            if (worker.exitCode !== null || worker.signalCode !== null) {
              throw new Error(`Worker exited before claiming the job.\n${workerErrorOutput}`)
            }

            try {
              const currentJob = await payload.findByID({
                id: job.id,
                collection: 'payload-jobs',
                overrideAccess: true,
              })

              processingUntil = currentJob.processingUntil
            } catch (error) {
              const cause = error instanceof Error ? error.cause : undefined
              const isDatabaseLocked =
                (error instanceof Error && error.message.includes('database is locked')) ||
                (cause instanceof Error && cause.message.includes('database is locked'))

              if (!isDatabaseLocked) {
                throw error
              }
            }

            await wait(50)
          }

          expect(processingUntil).toBeTruthy()
          expect(worker.kill('SIGKILL')).toBe(true)
          expect((await workerExit).signal).toBe('SIGKILL')

          const millisecondsUntilRecovery = new Date(processingUntil!).getTime() - Date.now() + 100
          await wait(Math.max(millisecondsUntilRecovery, 0))

          const replacementWorkerResult = await payload.jobs.runByID({
            id: job.id,
            silent: true,
            overrideAccess: true,
          })
          const completedJob = await payload.findByID({
            id: job.id,
            collection: 'payload-jobs',
            overrideAccess: true,
          })
          const createdPosts = await payload.find({
            collection: 'posts',
            where: { title: { equals: postTitle } },
            overrideAccess: true,
          })

          expect(replacementWorkerResult.jobStatus?.[job.id]?.status).toBe('success')
          expect(createdPosts.totalDocs).toBe(1)
          expect(completedJob.completedAt).toBeTruthy()
          expect(completedJob.hasError).toBe(false)
          expect(completedJob.totalTried).toBe(1)
        } finally {
          if (worker.exitCode === null && worker.signalCode === null) {
            worker.kill('SIGKILL')
            await workerExit
          }
        }
      },
    )

    test('should let only one replacement worker recover a job after its original worker stops responding', async ({
      payload,
    }) => {
      _internal_jobSystemGlobals.shouldAutoRun = false
      payload.config.jobs.deleteJobOnComplete = false
      // Short lease (shorter than 500ms task delay in longRunning workflow) to simulate lease expiry
      payload.config.jobs.processingLease.duration = 300
      payload.config.jobs.processingLease.safetyBuffer = 250

      const postTitle = 'created by the replacement worker'
      const job = await payload.jobs.queue({
        input: { postTitle },
        queue: 'worker-recovery',
        workflow: 'longRunning',
        overrideAccess: true,
      })
      const originalWorker = payload.jobs.run({
        queue: 'worker-recovery',
        silent: true,
        overrideAccess: true,
      })

      // Wait until the first worker starts, then let its short lease expire as if it stopped.
      await expect
        .poll(
          async () =>
            (
              await payload.findByID({
                id: job.id,
                collection: 'payload-jobs',
                overrideAccess: true,
              })
            ).processingToken,
        )
        .toBeTruthy()
      await wait(350)
      // Give the replacement worker the normal lease so it can finish the long-running job.
      Object.assign(payload.config.jobs.processingLease, processingLeaseDefaults)

      const replacementWorkers = await Promise.all(
        Array.from({ length: 10 }, () =>
          payload.jobs.run({
            limit: 1,
            queue: 'worker-recovery',
            silent: true,
            overrideAccess: true,
          }),
        ),
      )
      const originalWorkerResult = await originalWorker

      const completedJob = await payload.findByID({
        id: job.id,
        collection: 'payload-jobs',
        overrideAccess: true,
      })
      const createdPosts = await payload.find({
        collection: 'posts',
        where: { title: { equals: postTitle } },
        overrideAccess: true,
      })
      const workersThatRecoveredTheJob = replacementWorkers.filter(
        (result) => result.jobStatus?.[job.id],
      )

      expect(originalWorkerResult.jobStatus?.[job.id]).toBeUndefined()
      expect(workersThatRecoveredTheJob).toHaveLength(1)
      expect(workersThatRecoveredTheJob[0]?.jobStatus?.[job.id]?.status).toBe('success')
      expect(createdPosts.totalDocs).toBe(1)
      expect(completedJob.completedAt).toBeTruthy()
      expect(completedJob.hasError).toBe(false)
      expect(completedJob.totalTried).toBe(1)
    })

    test('should not let another worker pick up a healthy long-running job', async ({
      payload,
    }) => {
      _internal_jobSystemGlobals.shouldAutoRun = false
      expect(payload.config.jobs.processingLease.duration).toBe(20 * 60 * 1000)
      expect(payload.config.jobs.processingLease.safetyBuffer).toBe(30_000)
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.processingLease.duration = 5000
      payload.config.jobs.processingLease.safetyBuffer = 300

      const postTitle = 'created by the healthy worker'
      const job = await payload.jobs.queue({
        input: { postTitle },
        workflow: 'longRunning',
        overrideAccess: true,
      })
      const firstWorker = payload.jobs.run({ silent: true, overrideAccess: true })

      await expect
        .poll(
          async () =>
            (
              await payload.findByID({
                id: job.id,
                collection: 'payload-jobs',
                overrideAccess: true,
              })
            ).processingToken,
        )
        .toBeTruthy()
      // Wait longer than the original lease. Heartbeats must keep the first worker active.
      await wait(6000)

      const secondWorkerResult = await payload.jobs.run({ silent: true, overrideAccess: true })
      const firstWorkerResult = await firstWorker
      const completedJob = await payload.findByID({
        id: job.id,
        collection: 'payload-jobs',
        overrideAccess: true,
      })
      const createdPosts = await payload.find({
        collection: 'posts',
        where: { title: { equals: postTitle } },
        overrideAccess: true,
      })
      Object.assign(payload.config.jobs.processingLease, processingLeaseDefaults)

      expect(secondWorkerResult.jobStatus?.[job.id]).toBeUndefined()
      expect(firstWorkerResult.jobStatus?.[job.id]?.status).toBe('success')
      expect(createdPosts.totalDocs).toBe(1)
      expect(completedJob.completedAt).toBeTruthy()
      expect(completedJob.totalTried).toBe(1)
    })

    test('should recover an interrupted job without consuming a retry', async ({ payload }) => {
      _internal_jobSystemGlobals.shouldAutoRun = false
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.processingLease.duration = 300
      payload.config.jobs.processingLease.safetyBuffer = 250

      const postTitle = 'created after retry-free recovery'
      const job = await payload.jobs.queue({
        input: { postTitle },
        workflow: 'longRunning',
        overrideAccess: true,
      })

      const unresponsiveWorkerResult = await payload.jobs.run({
        silent: true,
        overrideAccess: true,
      })
      // Give the replacement worker the normal lease so it can finish the long-running job.
      Object.assign(payload.config.jobs.processingLease, processingLeaseDefaults)
      const replacementWorkerResult = await payload.jobs.run({ silent: true, overrideAccess: true })

      const completedJob = await payload.findByID({
        id: job.id,
        collection: 'payload-jobs',
        overrideAccess: true,
      })
      const createdPosts = await payload.find({
        collection: 'posts',
        where: { title: { equals: postTitle } },
        overrideAccess: true,
      })

      expect(unresponsiveWorkerResult.jobStatus?.[job.id]).toBeUndefined()
      expect(replacementWorkerResult.jobStatus?.[job.id]?.status).toBe('success')
      expect(createdPosts.totalDocs).toBe(1)
      expect(completedJob.completedAt).toBeTruthy()
      expect(completedJob.hasError).toBe(false)
      expect(completedJob.totalTried).toBe(1)
    })

    test('should ignore task results from a timed-out worker after another worker recovers the job', async ({
      payload,
    }) => {
      _internal_jobSystemGlobals.shouldAutoRun = false
      payload.config.jobs.deleteJobOnComplete = false
      payload.config.jobs.processingLease.duration = 300
      payload.config.jobs.processingLease.safetyBuffer = 250

      const postTitle = 'created after ignoring stale task results'
      const job = await payload.jobs.queue({
        input: { postTitle },
        workflow: 'longRunning',
        overrideAccess: true,
      })
      const timedOutWorker = payload.jobs.run({ silent: true, overrideAccess: true })

      await expect
        .poll(
          async () =>
            (
              await payload.findByID({
                id: job.id,
                collection: 'payload-jobs',
                overrideAccess: true,
              })
            ).processingToken,
        )
        .toBeTruthy()
      await wait(350)
      // Give the replacement worker the normal lease so it can finish the long-running job.
      Object.assign(payload.config.jobs.processingLease, processingLeaseDefaults)

      const replacementWorkerResult = await payload.jobs.run({ silent: true, overrideAccess: true })
      const timedOutWorkerResult = await timedOutWorker
      const completedJob = await payload.findByID({
        id: job.id,
        collection: 'payload-jobs',
        overrideAccess: true,
      })
      const createdPosts = await payload.find({
        collection: 'posts',
        where: { title: { equals: postTitle } },
        overrideAccess: true,
      })

      expect(timedOutWorkerResult.jobStatus?.[job.id]).toBeUndefined()
      expect(replacementWorkerResult.jobStatus?.[job.id]?.status).toBe('success')
      expect(createdPosts.totalDocs).toBe(1)
      expect(completedJob.log).toHaveLength(4)
      expect(new Set(completedJob.log?.map(({ taskID }) => taskID)).size).toBe(4)
      expect(completedJob.completedAt).toBeTruthy()
      expect(completedJob.hasError).toBe(false)
    })
  })

  test('can queue and run via the endpoint single tasks without workflows', async ({
    payload,
    restClient,
  }) => {
    const workflowsRef = payload.config.jobs.workflows
    delete payload.config.jobs.workflows
    await payload.jobs.queue({
      task: 'CreateSimple',
      input: {
        message: 'from single task',
      },
      overrideAccess: true,
    })

    await restClient.GET('/payload-jobs/run?silent=true', {
      headers: {
        Authorization: `JWT ${token}`,
      },
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('from single task')
    payload.config.jobs.workflows = workflowsRef
  })

  // Task rollbacks are not supported in the current version of Payload. This test will be re-enabled when task rollbacks are supported once we figure out the transaction issues
  test.skip('transaction test against payload-jobs collection', async ({ payload }) => {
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
        overrideAccess: true,
      })

      const _req = await createPayloadRequest({ payload })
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
          processingUntil: new Date(Date.now() + 60_000).toISOString(),
          taskSlug: 'CreateSimple',
        },
        overrideAccess: true,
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
          processingUntil: new Date(Date.now() + 60_000).toISOString(),
          taskSlug: 'CreateSimple',
        },
        overrideAccess: true,
      })

      await payload.create({
        collection: 'simple',
        req: t2Req,
        data: {
          title: 'from single task',
        },
        overrideAccess: true,
      })

      await payload.update({
        collection: 'payload-jobs',
        id,
        req: t1Req,
        data: {
          input: {
            message: 'Number ' + i + ' Update 3',
          },
          processingUntil: new Date(Date.now() + 60_000).toISOString(),
          taskSlug: 'CreateSimple',
        },
        overrideAccess: true,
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
          processingUntil: new Date(Date.now() + 60_000).toISOString(),
          taskSlug: 'CreateSimple',
        },
        overrideAccess: true,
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
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(30)
  })

  test('can queue single tasks 8 times', async ({ payload }) => {
    for (let i = 0; i < 8; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })
    }

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(8)
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[7]?.title).toBe('from single task')
  })

  test('can queue single tasks hundreds of times', async ({ payload }) => {
    const numberOfTasks = 150
    // TODO: Ramp up the limit from 150 to 500 or 1000, to test reliability of the database
    payload.config.jobs.deleteJobOnComplete = false
    for (let i = 0; i < numberOfTasks; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })
    }

    // Content API caps bulk updates at 100 documents, and jobs.run claims the batch with updateJobs.
    const maxTasksPerRun = payload.db.name === 'content-api' ? 100 : numberOfTasks

    for (let offset = 0; offset < numberOfTasks; offset += maxTasksPerRun) {
      await payload.jobs.run({
        limit: Math.min(maxTasksPerRun, numberOfTasks - offset),
        silent: true,
        overrideAccess: true,
      })
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: numberOfTasks,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(numberOfTasks) // Default limit: 10
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[numberOfTasks - 1]?.title).toBe('from single task')
  })

  test('ensure default jobs run limit of 10 works', async ({ payload }) => {
    for (let i = 0; i < 65; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })
    }

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 1000,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(10) // Default limit: 10
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[9]?.title).toBe('from single task')
  })

  test('ensure jobs run limit can be customized', async ({ payload }) => {
    for (let i = 0; i < 110; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })
    }

    await payload.jobs.run({
      limit: 42,
      silent: true,
      overrideAccess: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 1000,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(42) // Default limit: 10
    expect(allSimples.docs[0]?.title).toBe('from single task')
    expect(allSimples.docs[30]?.title).toBe('from single task')
    expect(allSimples.docs[41]?.title).toBe('from single task')
  })

  test('can queue different kinds of single tasks multiple times', async ({ payload }) => {
    for (let i = 0; i < 3; i++) {
      await payload.jobs.queue({
        task: 'CreateSimpleWithDuplicateMessage',
        input: {
          message: 'hello',
        },
        overrideAccess: true,
      })
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })
      await payload.jobs.queue({
        task: 'CreateSimpleWithDuplicateMessage',
        input: {
          message: 'hello',
        },
        overrideAccess: true,
      })
    }

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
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

  test('can queue external tasks', async ({ payload }) => {
    await payload.jobs.queue({
      task: 'ExternalTask',
      input: {
        message: 'external',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('external')
  })

  test('can queue external workflow that is running external task', async ({ payload }) => {
    await payload.jobs.queue({
      workflow: 'externalWorkflow',
      input: {
        message: 'externalWorkflow',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples.docs[0]?.title).toBe('externalWorkflow')
  })

  test('ensure payload.jobs.runByID works and only runs the specified job', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false

    let lastJobID: null | number | string = null
    for (let i = 0; i < 3; i++) {
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
      })
      lastJobID = job.id
    }
    if (!lastJobID) {
      throw new Error('No job ID found after queuing jobs')
    }

    await payload.jobs.runByID({
      id: lastJobID,
      silent: true,
      overrideAccess: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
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
      overrideAccess: true,
    })

    expect(allCompletedJobs.totalDocs).toBe(1)
    expect(allCompletedJobs.docs[0]?.id).toBe(lastJobID)
  })

  test('ensure where query for id in payload.jobs.run works and only runs the specified job', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false

    let lastJobID: null | number | string = null
    for (let i = 0; i < 3; i++) {
      const job = await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: 'from single task',
        },
        overrideAccess: true,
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
      overrideAccess: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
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
      overrideAccess: true,
    })

    expect(allCompletedJobs.totalDocs).toBe(1)
    expect(allCompletedJobs.docs[0]?.id).toBe(lastJobID)
  })

  test('ensure where query for input data in payload.jobs.run works and only runs the specified job', async ({
    payload,
  }) => {
    payload.config.jobs.deleteJobOnComplete = false

    for (let i = 0; i < 3; i++) {
      await payload.jobs.queue({
        task: 'CreateSimple',
        input: {
          message: `from single task ${i}`,
        },
        overrideAccess: true,
      })
    }

    await payload.jobs.run({
      silent: true,
      where: {
        'input.message': {
          equals: 'from single task 2',
        },
      },
      overrideAccess: true,
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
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
      overrideAccess: true,
    })

    expect(allCompletedJobs.totalDocs).toBe(1)
    expect((allCompletedJobs.docs[0]?.input as any).message).toBe('from single task 2')
  })

  test('can run sub-tasks', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false
    const job = await payload.jobs.queue({
      workflow: 'subTask',
      input: {
        message: 'hello!',
      },
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(2)
    expect(allSimples.docs[0]?.title).toBe('hello!')
    expect(allSimples.docs[1]?.title).toBe('hello!')

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    expect(jobAfterRun?.log?.[0]?.taskID).toBe('create doc 1')
    expect(jobAfterRun?.log?.[0]?.parent).toMatchObject({
      taskID: 'create two docs',
      taskSlug: 'inline',
    })

    expect(jobAfterRun?.log?.[1]?.taskID).toBe('create doc 2')
    expect(jobAfterRun?.log?.[1]?.parent).toMatchObject({
      taskID: 'create two docs',
      taskSlug: 'inline',
    })

    expect(jobAfterRun?.log?.[2]?.taskID).toBe('create two docs')
  })

  test('ensure successful sub-tasks are not retried', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'subTaskFails',
      input: {
        message: 'hello!',
      },
      overrideAccess: true,
    })

    let hasJobsRemaining = true

    while (hasJobsRemaining) {
      const response = await payload.jobs.run({ silent: true, overrideAccess: true })

      if (response.noJobsRemaining) {
        hasJobsRemaining = false
      }
    }

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples?.docs?.[0]?.title).toBe('hello!')

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // @ts-expect-error
    expect(jobAfterRun.input.amountTask2Retried).toBe(3)
    // @ts-expect-error
    expect(jobAfterRun.input.amountTask1Retried).toBe(0)
  })

  test('ensure jobs can be cancelled using payload.jobs.cancelByID', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'longRunning',
      input: {},
      overrideAccess: true,
    })
    void payload.jobs.run({ silent: true, overrideAccess: true }).catch((_ignored) => {})
    await new Promise((resolve) => setTimeout(resolve, 1000))

    // Should be in processing - ensure job is running
    const jobAfterRunProcessing = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      depth: 0,
      overrideAccess: true,
    })
    expect(jobAfterRunProcessing.processingUntil).toBeTruthy()
    expect(jobAfterRunProcessing.processingToken).toBeTruthy()

    // Should be in processing - cancel job
    await payload.jobs.cancelByID({
      id: job.id,
      overrideAccess: true,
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
      overrideAccess: true,
    })

    expect(Boolean(jobAfterRun.completedAt)).toBe(false)
    expect(jobAfterRun.hasError).toBe(true)
    // @ts-expect-error error is not typed
    expect(jobAfterRun.error?.cancelled).toBe(true)
    expect(jobAfterRun.processingToken).toBeFalsy()
    expect(jobAfterRun.processingUntil).toBeFalsy()

    // Ensure job is not retried
    const runResponse = await payload.jobs.run({ silent: true, overrideAccess: true })
    expect(runResponse.noJobsRemaining).toBe(true)
    expect(runResponse.jobStatus).toBeUndefined()
  })

  test('should cancel only the scheduled job with the exact input message', async ({ payload }) => {
    const message = "Editor's Café/UK"
    const waitUntil = new Date(Date.now() + 60_000)
    const job = await payload.jobs.queue({
      input: { message },
      overrideAccess: true,
      task: 'CreateSimple',
      waitUntil,
    })
    const otherJob = await payload.jobs.queue({
      input: { message: `${message} 2` },
      overrideAccess: true,
      task: 'CreateSimple',
      waitUntil,
    })

    const where: Where = {
      and: [{ taskSlug: { equals: 'CreateSimple' } }, { 'input.message': { equals: message } }],
    }
    const { totalDocs } = await payload.count({
      collection: 'payload-jobs',
      overrideAccess: true,
      where,
    })
    expect(totalDocs).toBe(1)

    await payload.jobs.cancel({ overrideAccess: true, where })

    const canceled = await payload.findByID({
      id: job.id,
      collection: 'payload-jobs',
      overrideAccess: true,
    })
    const pending = await payload.findByID({
      id: otherJob.id,
      collection: 'payload-jobs',
      overrideAccess: true,
    })
    expect(canceled.error).toMatchObject({ cancelled: true })
    expect(pending.hasError).toBe(false)
    expect(pending.waitUntil).toBe(waitUntil.toISOString())
  })

  test('ensure jobs can be cancelled using payload.jobs.cancel', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'longRunning',
      input: {},
      overrideAccess: true,
    })
    void payload.jobs.run({ silent: true, overrideAccess: true }).catch((_ignored) => {})
    await new Promise((resolve) => setTimeout(resolve, 1000))

    // Cancel all jobs
    await payload.jobs.cancel({
      where: {
        id: {
          exists: true,
        },
      },
      overrideAccess: true,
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
      overrideAccess: true,
    })

    expect(Boolean(jobAfterRun.completedAt)).toBe(false)
    expect(jobAfterRun.hasError).toBe(true)
    // @ts-expect-error error is not typed
    expect(jobAfterRun.error?.cancelled).toBe(true)
    expect(jobAfterRun.processingToken).toBeFalsy()
    expect(jobAfterRun.processingUntil).toBeFalsy()
  })

  test('ensure jobs can cancel themselves by throwing a JobCancelledError in workflow handler', async ({
    payload,
  }) => {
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
        overrideAccess: true,
      })
      const runResponse = await payload.jobs.run({ silent: true, overrideAccess: true })
      expect(runResponse.remainingJobsFromQueried).toBe(1)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
      })

      // @ts-expect-error error is not typed
      expect(jobAfterRun.error?.message).toBe('Failed, not cancelled')
      expect(jobAfterRun.totalTried).toBe(1)
      expect(jobAfterRun.hasError).toBe(false)

      const runResponse2 = await payload.jobs.run({ silent: true, overrideAccess: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(1)
      expect(runResponse2.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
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
        overrideAccess: true,
      })

      const runResponse = await payload.jobs.run({ silent: true, overrideAccess: true })
      expect(runResponse.remainingJobsFromQueried).toBe(0)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error-reached-max-retries')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
      })

      expect(Boolean(jobAfterRun.completedAt)).toBe(false)
      expect(jobAfterRun.hasError).toBe(true)
      // @ts-expect-error error is not typed
      expect(jobAfterRun.error?.cancelled).toBe(true)
      expect(jobAfterRun.processingUntil).toBeFalsy()

      // Run again to ensure the job is not retried
      const runResponse2 = await payload.jobs.run({ silent: true, overrideAccess: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(0)
      expect(runResponse2.jobStatus).toBeUndefined()

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
      })

      expect(jobAfterRun2.totalTried).toBe(jobAfterRun.totalTried)
      expect(jobAfterRun2.hasError).toBe(true)
    }
  })

  test('ensure jobs can cancel themselves by throwing a JobCancelledError in task handler', async ({
    payload,
  }) => {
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
        overrideAccess: true,
      })
      const runResponse = await payload.jobs.run({ silent: true, overrideAccess: true })
      expect(runResponse.remainingJobsFromQueried).toBe(1)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
      })

      expect(jobAfterRun.log?.length).toBe(1)
      expect(jobAfterRun?.log?.[0]?.error?.message).toBe('Failed, not cancelled')
      expect(jobAfterRun.totalTried).toBe(1)
      expect(jobAfterRun.hasError).toBe(false)

      const runResponse2 = await payload.jobs.run({ silent: true, overrideAccess: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(1)
      expect(runResponse2.jobStatus?.[job.id]?.status).toBe('error')

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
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
        overrideAccess: true,
      })
      console.log('running job')

      const runResponse = await payload.jobs.run({ silent: true, overrideAccess: true })
      console.log('runResponse', runResponse)
      expect(runResponse.remainingJobsFromQueried).toBe(0)
      expect(runResponse.jobStatus?.[job.id]?.status).toBe('error-reached-max-retries')

      const jobAfterRun = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
      })

      expect(Boolean(jobAfterRun.completedAt)).toBe(false)
      expect(jobAfterRun.hasError).toBe(true)
      // @ts-expect-error error is not typed
      expect(jobAfterRun.error?.cancelled).toBe(true)
      expect(jobAfterRun.processingUntil).toBeFalsy()

      // Run again to ensure the job is not retried
      const runResponse2 = await payload.jobs.run({ silent: true, overrideAccess: true })
      expect(runResponse2.remainingJobsFromQueried).toBe(0)
      expect(runResponse2.jobStatus).toBeUndefined()

      const jobAfterRun2 = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        depth: 0,
        overrideAccess: true,
      })

      expect(jobAfterRun2.totalTried).toBe(jobAfterRun.totalTried)
      expect(jobAfterRun2.hasError).toBe(true)
    }
  })

  test('can tasks throw error', async ({ payload }) => {
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      task: 'ThrowError',
      input: {},
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    expect(jobAfterRun.hasError).toBe(true)
    expect(jobAfterRun.log?.length).toBe(1)
    expect(jobAfterRun?.log?.[0]?.error?.message).toBe('failed')
    expect(jobAfterRun?.log?.[0]?.state).toBe('failed')
  })

  test('can reliably run workflows with parallel tasks', async ({ payload }) => {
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
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: true, overrideAccess: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // error can be defined while hasError is true, as hasError: true is only set if the job cannot retry anymore.
    expect(Boolean(jobAfterRun.error)).toBe(false)
    expect(jobAfterRun.hasError).toBe(false)
    expect(jobAfterRun.log?.length).toBe(amount)

    const simpleDocs = await payload.find({
      collection: 'simple',
      limit: amount,
      depth: 0,
      overrideAccess: true,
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

  test('can reliably run workflows with parallel tasks that complete immediately', async ({
    payload,
  }) => {
    const amount = 20
    payload.config.jobs.deleteJobOnComplete = false

    const job = await payload.jobs.queue({
      workflow: 'fastParallelTask',
      input: {
        amount,
      },
      overrideAccess: true,
    })

    await payload.jobs.run({ silent: false, overrideAccess: true })

    const jobAfterRun = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
    })

    // error can be defined while hasError is true, as hasError: true is only set if the job cannot retry anymore.
    expect(Boolean(jobAfterRun.error)).toBe(false)
    expect(jobAfterRun.hasError).toBe(false)
    expect(jobAfterRun.log?.length).toBe(amount)
  })

  test('can create and autorun jobs', async ({ payload }) => {
    await payload.jobs.queue({
      workflow: 'inlineTaskTest',
      queue: 'autorunSecond',
      input: {
        message: 'hello!',
      },
      overrideAccess: true,
    })

    await waitUntilAutorunIsDone({
      payload,
      queue: 'autorunSecond',
    })

    const allSimples = await payload.find({
      collection: 'simple',
      limit: 100,
      overrideAccess: true,
    })

    expect(allSimples.totalDocs).toBe(1)
    expect(allSimples?.docs?.[0]?.title).toBe('hello!')
  })

  test.describe('concurrency controls', () => {
    test('should store concurrencyKey when queuing jobs with concurrency config', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'resource-1',
        },
        overrideAccess: true,
      })

      expect(job.concurrencyKey).toBe('exclusive:resource-1')
    })

    test('should not store concurrencyKey for workflows without concurrency config', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const job = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: {
          resourceId: 'resource-1',
        },
        overrideAccess: true,
      })

      expect(job.concurrencyKey).toBeFalsy()
    })

    test('should run jobs with different concurrencyKeys in parallel', async ({ payload }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue two jobs with different resourceIds (different concurrency keys)
      const job1 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'resource-A',
          delayMs: 200,
        },
        overrideAccess: true,
      })

      const job2 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'resource-B',
          delayMs: 200,
        },
        overrideAccess: true,
      })

      // Run jobs - they should run in parallel since they have different keys
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      // Both jobs should be completed
      const job1After = await payload.findByID({
        collection: 'payload-jobs',
        id: job1.id,
        overrideAccess: true,
      })
      const job2After = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
        overrideAccess: true,
      })

      expect(job1After.completedAt).toBeDefined()
      expect(job2After.completedAt).toBeDefined()
    })

    test('should run jobs with same concurrencyKey exclusively (one at a time)', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue two jobs with the SAME resourceId (same concurrency key)
      const job1 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
        overrideAccess: true,
      })

      const job2 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
        overrideAccess: true,
      })

      // Both jobs should have the same concurrency key
      expect(job1.concurrencyKey).toBe('exclusive:same-resource')
      expect(job2.concurrencyKey).toBe('exclusive:same-resource')

      // Run jobs with limit 10 - due to exclusive concurrency, only one should run
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      // Check job states - one should be complete, the other still pending
      const job1After = await payload.findByID({
        collection: 'payload-jobs',
        id: job1.id,
        overrideAccess: true,
      })
      const job2After = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
        overrideAccess: true,
      })

      // First job should be completed
      expect(job1After.completedAt).toBeDefined()
      // Second job should still be pending (not yet run due to exclusive lock)
      expect(job2After.completedAt).toBeFalsy()
      expect(job2After.processingUntil).toBeFalsy()

      // Run jobs again - now the second job should complete
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      const job2Final = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
        overrideAccess: true,
      })

      expect(job2Final.completedAt).toBeDefined()
    })

    test('should verify exclusive concurrency prevents race conditions', async ({ payload }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue 3 jobs with the same concurrency key
      const jobs = await Promise.all([
        payload.jobs.queue({
          workflow: 'exclusiveConcurrency',
          input: { resourceId: 'race-test', delayMs: 50 },
          overrideAccess: true,
        }),
        payload.jobs.queue({
          workflow: 'exclusiveConcurrency',
          input: { resourceId: 'race-test', delayMs: 50 },
          overrideAccess: true,
        }),
        payload.jobs.queue({
          workflow: 'exclusiveConcurrency',
          input: { resourceId: 'race-test', delayMs: 50 },
          overrideAccess: true,
        }),
      ])

      // Run with high limit - exclusive concurrency should still only run one at a time
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      // Count completed jobs - should be exactly 1
      const jobsAfterFirstRun = await Promise.all(
        jobs.map((job) =>
          payload.findByID({
            collection: 'payload-jobs',
            id: job.id,
            overrideAccess: true,
          }),
        ),
      )

      const completedCount = jobsAfterFirstRun.filter((j) => j.completedAt).length
      expect(completedCount).toBe(1)

      // Run again - should complete another one
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      const jobsAfterSecondRun = await Promise.all(
        jobs.map((job) =>
          payload.findByID({
            collection: 'payload-jobs',
            id: job.id,
            overrideAccess: true,
          }),
        ),
      )

      const completedCount2 = jobsAfterSecondRun.filter((j) => j.completedAt).length
      expect(completedCount2).toBe(2)

      // Run once more - all should be complete
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      const jobsAfterThirdRun = await Promise.all(
        jobs.map((job) =>
          payload.findByID({
            collection: 'payload-jobs',
            id: job.id,
            overrideAccess: true,
          }),
        ),
      )

      const completedCount3 = jobsAfterThirdRun.filter((j) => j.completedAt).length
      expect(completedCount3).toBe(3)
    })

    test('should allow parallel execution for jobs without concurrency config', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue two jobs with the same resourceId but NO concurrency config
      const job1 = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
        overrideAccess: true,
      })

      const job2 = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: {
          resourceId: 'same-resource',
          delayMs: 100,
        },
        overrideAccess: true,
      })

      // Neither should have a concurrency key
      expect(job1.concurrencyKey).toBeFalsy()
      expect(job2.concurrencyKey).toBeFalsy()

      // Run jobs - both should run in parallel since there's no concurrency control
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      // Both jobs should be completed
      const job1After = await payload.findByID({
        collection: 'payload-jobs',
        id: job1.id,
        overrideAccess: true,
      })
      const job2After = await payload.findByID({
        collection: 'payload-jobs',
        id: job2.id,
        overrideAccess: true,
      })

      expect(job1After.completedAt).toBeDefined()
      expect(job2After.completedAt).toBeDefined()
    })

    test('should handle mixed scenario: concurrent and non-concurrent jobs together', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue jobs: 2 with same concurrency key, 1 with different key, 1 without concurrency
      const concurrentJob1 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'shared-key', delayMs: 50 },
        overrideAccess: true,
      })

      const concurrentJob2 = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'shared-key', delayMs: 50 },
        overrideAccess: true,
      })

      const differentKeyJob = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'different-key', delayMs: 50 },
        overrideAccess: true,
      })

      const noConcurrencyJob = await payload.jobs.queue({
        workflow: 'noConcurrency',
        input: { resourceId: 'any', delayMs: 50 },
        overrideAccess: true,
      })

      // Run all jobs
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      const results = await Promise.all([
        payload.findByID({
          collection: 'payload-jobs',
          id: concurrentJob1.id,
          overrideAccess: true,
        }),
        payload.findByID({
          collection: 'payload-jobs',
          id: concurrentJob2.id,
          overrideAccess: true,
        }),
        payload.findByID({
          collection: 'payload-jobs',
          id: differentKeyJob.id,
          overrideAccess: true,
        }),
        payload.findByID({
          collection: 'payload-jobs',
          id: noConcurrencyJob.id,
          overrideAccess: true,
        }),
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
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      const concurrentJob2After = await payload.findByID({
        collection: 'payload-jobs',
        id: concurrentJob2.id,
        overrideAccess: true,
      })
      expect(concurrentJob2After.completedAt).toBeDefined()
    })

    test('should preserve FIFO order for jobs with same concurrencyKey', async ({ payload }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue 3 jobs with same key in specific order
      const jobA = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'fifo-test', delayMs: 10 },
        overrideAccess: true,
      })
      await wait(10) // Small delay to ensure different createdAt

      const jobB = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'fifo-test', delayMs: 10 },
        overrideAccess: true,
      })
      await wait(10)

      const jobC = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'fifo-test', delayMs: 10 },
        overrideAccess: true,
      })

      // Run first cycle - jobA should complete
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      let results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id, overrideAccess: true }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeFalsy() // B waiting
      expect(results[2].completedAt).toBeFalsy() // C waiting

      // Run second cycle - jobB should complete (not C)
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id, overrideAccess: true }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeFalsy() // C still waiting

      // Run third cycle - jobC should complete
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id, overrideAccess: true }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeDefined() // C completed
    })

    test('should preserve LIFO order when processingOrder is set to -createdAt', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue 3 jobs with same key in specific order
      const jobA = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'lifo-test', delayMs: 10 },
        queue: 'lifo',
        overrideAccess: true,
      })
      await wait(10) // Small delay to ensure different createdAt

      const jobB = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'lifo-test', delayMs: 10 },
        queue: 'lifo',
        overrideAccess: true,
      })
      await wait(10)

      const jobC = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'lifo-test', delayMs: 10 },
        queue: 'lifo',
        overrideAccess: true,
      })

      // Run first cycle with LIFO order - jobC (newest) should complete
      await payload.jobs.run({ silent: true, limit: 10, queue: 'lifo', overrideAccess: true })

      let results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id, overrideAccess: true }),
      ])

      expect(results[0].completedAt).toBeFalsy() // A waiting
      expect(results[1].completedAt).toBeFalsy() // B waiting
      expect(results[2].completedAt).toBeDefined() // C completed (newest)

      // Run second cycle - jobB should complete (not A)
      await payload.jobs.run({ silent: true, limit: 10, queue: 'lifo', overrideAccess: true })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id, overrideAccess: true }),
      ])

      expect(results[0].completedAt).toBeFalsy() // A still waiting
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeDefined() // C completed

      // Run third cycle - jobA should complete
      await payload.jobs.run({ silent: true, limit: 10, queue: 'lifo', overrideAccess: true })

      results = await Promise.all([
        payload.findByID({ collection: 'payload-jobs', id: jobA.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobB.id, overrideAccess: true }),
        payload.findByID({ collection: 'payload-jobs', id: jobC.id, overrideAccess: true }),
      ])

      expect(results[0].completedAt).toBeDefined() // A completed
      expect(results[1].completedAt).toBeDefined() // B completed
      expect(results[2].completedAt).toBeDefined() // C completed
    })

    test('should block new pending jobs when a job with same key is already running', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue and start running a long job
      await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'running-test', delayMs: 500 },
        overrideAccess: true,
      })

      // Start the job running (don't await completion)
      const runPromise = payload.jobs.run({ silent: true, limit: 1, overrideAccess: true })

      // Wait a bit for the job to start processing
      await wait(50)

      // Queue another job with the same key while first is running
      const pendingJob = await payload.jobs.queue({
        workflow: 'exclusiveConcurrency',
        input: { resourceId: 'running-test', delayMs: 50 },
        overrideAccess: true,
      })

      // Try to run the pending job - should be blocked
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      // Check that pendingJob didn't complete (runningJob still processing)
      const pendingJobStatus = await payload.findByID({
        collection: 'payload-jobs',
        id: pendingJob.id,
        overrideAccess: true,
      })

      expect(pendingJobStatus.completedAt).toBeFalsy()
      expect(pendingJobStatus.processingUntil).toBeFalsy()

      // Wait for original job to complete
      await runPromise

      // Now run again - pendingJob should complete
      await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

      const pendingJobFinal = await payload.findByID({
        collection: 'payload-jobs',
        id: pendingJob.id,
        overrideAccess: true,
      })

      expect(pendingJobFinal.completedAt).toBeDefined()
    })

    test('should pass queue name to concurrency key function for queue-specific concurrency', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      // Queue jobs to different queues with same resource ID
      // Using queueSpecificConcurrency workflow which includes queue in the key
      const defaultQueueJob = await payload.jobs.queue({
        workflow: 'queueSpecificConcurrency',
        input: { resourceId: 'queue-test', delayMs: 100 },
        overrideAccess: true,
        // default queue
      })

      const lifoQueueJob = await payload.jobs.queue({
        workflow: 'queueSpecificConcurrency',
        input: { resourceId: 'queue-test', delayMs: 100 },
        queue: 'lifo',
        overrideAccess: true,
      })

      // Jobs should have different concurrency keys because they include the queue name
      expect(defaultQueueJob.concurrencyKey).toBe('default:exclusive:queue-test')
      expect(lifoQueueJob.concurrencyKey).toBe('lifo:exclusive:queue-test')

      // Both should run in parallel since they have different keys
      await Promise.all([
        payload.jobs.run({ silent: true, limit: 10, queue: 'default', overrideAccess: true }),
        payload.jobs.run({ silent: true, limit: 10, queue: 'lifo', overrideAccess: true }),
      ])

      const results = await Promise.all([
        payload.findByID({
          collection: 'payload-jobs',
          id: defaultQueueJob.id,
          overrideAccess: true,
        }),
        payload.findByID({ collection: 'payload-jobs', id: lifoQueueJob.id, overrideAccess: true }),
      ])

      // Both should complete because they have different concurrency keys
      expect(results[0].completedAt).toBeDefined()
      expect(results[1].completedAt).toBeDefined()
    })

    test.describe('supersedes', () => {
      test('should delete older pending jobs when supersedes is enabled', async ({ payload }) => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue 3 jobs with same key - newer ones should supersede older pending ones
        const jobA = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-test', delayMs: 10 },
          overrideAccess: true,
        })

        const jobB = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-test', delayMs: 10 },
          overrideAccess: true,
        })

        const jobC = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-test', delayMs: 10 },
          overrideAccess: true,
        })

        // Job A and B should have been deleted when C was queued
        const jobAAfter = await payload
          .findByID({
            collection: 'payload-jobs',
            id: jobA.id,
            overrideAccess: true,
          })
          .catch(() => null)

        const jobBAfter = await payload
          .findByID({
            collection: 'payload-jobs',
            id: jobB.id,
            overrideAccess: true,
          })
          .catch(() => null)

        const jobCAfter = await payload.findByID({
          collection: 'payload-jobs',
          id: jobC.id,
          overrideAccess: true,
        })

        // A and B should be deleted
        expect(jobAAfter).toBeNull()
        expect(jobBAfter).toBeNull()
        // C should still exist
        expect(jobCAfter).not.toBeNull()
        expect(jobCAfter.concurrencyKey).toBe('supersedes:supersedes-test')
      })

      test('should not delete running jobs when supersedes is enabled', async ({ payload }) => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue and start running a job
        const runningJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-running-test', delayMs: 500 },
          overrideAccess: true,
        })

        // Start the job running (don't await completion)
        const runPromise = payload.jobs.run({ silent: true, limit: 1, overrideAccess: true })

        // Wait for job to start processing
        await wait(50)

        // Queue another job with same key while first is running
        const newJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'supersedes-running-test', delayMs: 10 },
          overrideAccess: true,
        })

        // The running job should NOT be deleted
        const runningJobAfter = await payload.findByID({
          collection: 'payload-jobs',
          id: runningJob.id,
          overrideAccess: true,
        })

        expect(runningJobAfter).not.toBeNull()
        expect(runningJobAfter.processingUntil).toBeTruthy()

        // The new job should exist
        const newJobAfter = await payload.findByID({
          collection: 'payload-jobs',
          id: newJob.id,
          overrideAccess: true,
        })

        expect(newJobAfter).not.toBeNull()

        // Wait for running job to complete
        await runPromise

        // Now run the new job
        await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

        const finalResults = await Promise.all([
          payload.findByID({ collection: 'payload-jobs', id: runningJob.id, overrideAccess: true }),
          payload.findByID({ collection: 'payload-jobs', id: newJob.id, overrideAccess: true }),
        ])

        // Both should have completed
        expect(finalResults[0].completedAt).toBeDefined()
        expect(finalResults[1].completedAt).toBeDefined()
      })

      test('should handle supersedes with multiple sequential queues', async ({ payload }) => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue jobs sequentially - each new job should delete previous pending ones
        const job1 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
          overrideAccess: true,
        })

        const job2 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
          overrideAccess: true,
        })

        const job3 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
          overrideAccess: true,
        })

        const job4 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
          overrideAccess: true,
        })

        const job5 = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'sequential-test', delayMs: 10 },
          overrideAccess: true,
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
              overrideAccess: true,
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
        await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

        const finalJob = await payload.findByID({
          collection: 'payload-jobs',
          id: lastExistingJob.id,
          overrideAccess: true,
        })

        expect(finalJob.completedAt).toBeDefined()
      })

      test('should supersede middle job when one is running and another queued', async ({
        payload,
      }) => {
        payload.config.jobs.deleteJobOnComplete = false

        // Queue and start running first job
        const runningJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'middle-test', delayMs: 300 },
          overrideAccess: true,
        })

        // Start job A running (don't await)
        const runPromise = payload.jobs.run({ silent: true, limit: 1, overrideAccess: true })

        // Wait for job to start
        await wait(50)

        // Queue second job while first is running
        const middleJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'middle-test', delayMs: 10 },
          overrideAccess: true,
        })

        // Queue third job - should delete middleJob
        const latestJob = await payload.jobs.queue({
          workflow: 'supersedesConcurrency',
          input: { resourceId: 'middle-test', delayMs: 10 },
          overrideAccess: true,
        })

        // Check states immediately after queuing
        const runningJobCheck = await payload.findByID({
          collection: 'payload-jobs',
          id: runningJob.id,
          overrideAccess: true,
        })

        const middleJobCheck = await payload
          .findByID({
            collection: 'payload-jobs',
            id: middleJob.id,
            overrideAccess: true,
          })
          .catch(() => null)

        const latestJobCheck = await payload.findByID({
          collection: 'payload-jobs',
          id: latestJob.id,
          overrideAccess: true,
        })

        // Running job should still exist and be processing
        expect(runningJobCheck.processingUntil).toBeTruthy()
        // Middle job should be deleted (superseded)
        expect(middleJobCheck).toBeNull()
        // Latest job should exist and be pending
        expect(latestJobCheck).not.toBeNull()
        expect(latestJobCheck.processingUntil).toBeFalsy()

        // Wait for running job to complete
        await runPromise

        // Run again to process the latest job
        await payload.jobs.run({ silent: true, limit: 10, overrideAccess: true })

        const finalResults = await Promise.all([
          payload.findByID({ collection: 'payload-jobs', id: runningJob.id, overrideAccess: true }),
          payload.findByID({ collection: 'payload-jobs', id: latestJob.id, overrideAccess: true }),
        ])

        // Both running and latest jobs should complete
        expect(finalResults[0].completedAt).toBeDefined()
        expect(finalResults[1].completedAt).toBeDefined()

        // Verify middle job is still deleted
        const middleJobFinal = await payload
          .findByID({
            collection: 'payload-jobs',
            id: middleJob.id,
            overrideAccess: true,
          })
          .catch(() => null)

        expect(middleJobFinal).toBeNull()
      })
    })
  })

  test.describe('cron recovery', () => {
    test('should recover cron after a transient DB error in jobs.run', async ({ payload }) => {
      // --- Step 1: Verify cron works normally ---

      _internal_jobSystemGlobals.shouldAutoRun = false

      await payload.jobs.queue({
        task: 'CreateSimple',
        input: { message: 'baseline-job' },
        queue: 'autorunSecond',
        overrideAccess: true,
      })

      _internal_jobSystemGlobals.shouldAutoRun = true
      await wait(2500)

      const baselineDocs = await payload.find({
        collection: 'simple',
        where: { title: { equals: 'baseline-job' } },
        overrideAccess: true,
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
        overrideAccess: true,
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
        overrideAccess: true,
      })

      // Wait for cron to pick up the new job on subsequent ticks
      await wait(3000)

      // --- Step 4: Verify recovery ---

      const afterRecoveryDocs = await payload.find({
        collection: 'simple',
        where: { title: { equals: 'after-recovery' } },
        overrideAccess: true,
      })
      expect(afterRecoveryDocs.totalDocs).toBe(1)

      // The cron's blocking flag should NOT be stuck
      const cronInstance = payload.crons[0] as any
      expect(cronInstance._states.blocking).toBe(false)
    })
  })

  test.describe('request isolation', () => {
    const mediaDir = path.resolve(dirname, 'media')

    test.afterEach(async () => {
      await rm(mediaDir, { force: true, recursive: true })
    })

    test('isolates req.file, req.context, and req.query across parallel upload jobs and matches sequential mode', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const jobSpecs = [
        { content: 'contents-of-report-a', depth: 1, filename: 'report-a.txt', owner: 'job-a' },
        { content: 'contents-of-report-b', depth: 2, filename: 'report-b.txt', owner: 'job-b' },
        { content: 'contents-of-report-c', depth: 3, filename: 'report-c.txt', owner: 'job-c' },
        { content: 'contents-of-report-d', depth: 4, filename: 'report-d.txt', owner: 'job-d' },
      ]

      const staleCallerFile = {
        name: 'caller-stale.txt',
        data: Buffer.from('stale-caller-bytes', 'utf8'),
        mimetype: 'text/plain',
        size: 18,
      }
      const staleCallerSizes = {
        callerThumb: Buffer.from('caller-thumb', 'utf8'),
      }

      const runBatch = async (sequential: boolean) => {
        const prefix = sequential ? 'seq' : 'par'
        const callerReq = await createPayloadRequest({
          context: { callerTag: `from-caller-${prefix}` },
          payload,
          user,
        })
        callerReq.file = staleCallerFile
        callerReq.files = { attachment: staleCallerFile }
        callerReq.payloadUploadSizes = staleCallerSizes
        callerReq.query = { existingParam: 'keep-me' }
        callerReq.transactionID = `caller-tx-${prefix}`

        for (const spec of jobSpecs) {
          await payload.jobs.queue({
            input: {
              content: `${prefix}-${spec.content}`,
              depth: spec.depth,
              filename: `${prefix}-${spec.filename}`,
              owner: `${prefix}-${spec.owner}`,
            },
            overrideAccess: true,
            task: 'CreateMediaWithContext',
          })
        }

        const clearBarrier = sequential ? () => undefined : setParallelJobBarrier(jobSpecs.length)

        try {
          await payload.jobs.run({
            limit: jobSpecs.length + 1,
            overrideAccess: true,
            req: callerReq,
            sequential,
            silent: true,
          })
        } finally {
          clearBarrier()
        }

        expect(callerReq.context).toEqual({ callerTag: `from-caller-${prefix}` })
        expect(callerReq.file).toBe(staleCallerFile)
        expect(callerReq.files).toEqual({ attachment: staleCallerFile })
        expect(callerReq.payloadUploadSizes).toBe(staleCallerSizes)
        expect(callerReq.query).toEqual({ existingParam: 'keep-me' })
        expect(callerReq.transactionID).toBe(`caller-tx-${prefix}`)

        const results: Array<{
          diskContent: string
          filename: string
          observedCallerTag: unknown
          observedContextOwner: unknown
          observedExistingQuery: unknown
          observedQueryDepth: unknown
          owner: string
        }> = []

        for (const spec of jobSpecs) {
          const { docs } = await payload.find({
            collection: 'media',
            limit: 10,
            overrideAccess: true,
            where: {
              owner: {
                equals: `${prefix}-${spec.owner}`,
              },
            },
          })

          expect(docs).toHaveLength(1)
          const doc = docs[0]!
          const diskContent = await readFile(path.resolve(mediaDir, doc.filename!), 'utf8')

          expect(doc.filename).toBe(`${prefix}-${spec.filename}`)
          expect(diskContent).toBe(`${prefix}-${spec.content}`)
          expect(doc.observedContextOwner).toBe(`${prefix}-${spec.owner}`)
          expect(doc.observedCallerTag).toBe(`from-caller-${prefix}`)
          expect(doc.observedQueryDepth).toBe(spec.depth)
          expect(doc.observedExistingQuery).toBe('keep-me')

          results.push({
            diskContent,
            filename: doc.filename!,
            observedCallerTag: doc.observedCallerTag,
            observedContextOwner: doc.observedContextOwner,
            observedExistingQuery: doc.observedExistingQuery,
            observedQueryDepth: doc.observedQueryDepth,
            owner: spec.owner,
          })
        }

        return results
      }

      const parallelResults = await runBatch(false)
      const sequentialResults = await runBatch(true)

      expect(parallelResults.map((item) => item.owner)).toEqual(
        sequentialResults.map((item) => item.owner),
      )
      expect(parallelResults.map((item) => item.observedQueryDepth)).toEqual(
        sequentialResults.map((item) => item.observedQueryDepth),
      )
    })

    test('isolates req.file and req.context across concurrent JSON workflow jobs', async ({
      payload,
    }) => {
      const specs = [
        { content: 'wf-a-bytes', depth: 1, filename: 'wf-a.txt', owner: 'wf-a' },
        { content: 'wf-b-bytes', depth: 2, filename: 'wf-b.txt', owner: 'wf-b' },
        { content: 'wf-c-bytes', depth: 3, filename: 'wf-c.txt', owner: 'wf-c' },
      ]

      const callerReq = await createPayloadRequest({
        context: { callerTag: 'json-wf-caller' },
        payload,
        user,
      })

      for (const spec of specs) {
        await payload.jobs.queue({
          input: spec,
          overrideAccess: true,
          workflow: 'createMediaWithContextJSON',
        })
      }

      const clearBarrier = setParallelJobBarrier(specs.length)

      try {
        await payload.jobs.run({
          limit: specs.length + 1,
          overrideAccess: true,
          req: callerReq,
          silent: true,
        })
      } finally {
        clearBarrier()
      }

      expect(callerReq.context).toEqual({ callerTag: 'json-wf-caller' })
      expect(callerReq.file).toBeUndefined()

      for (const spec of specs) {
        const { docs } = await payload.find({
          collection: 'media',
          limit: 10,
          overrideAccess: true,
          where: {
            owner: {
              equals: spec.owner,
            },
          },
        })

        expect(docs).toHaveLength(1)
        const doc = docs[0]!
        const diskContent = await readFile(path.resolve(mediaDir, doc.filename!), 'utf8')

        expect(doc.filename).toBe(spec.filename)
        expect(diskContent).toBe(spec.content)
        expect(doc.observedContextOwner).toBe(spec.owner)
        expect(doc.observedCallerTag).toBe('json-wf-caller')
        expect(doc.observedQueryDepth).toBe(spec.depth)
      }
    })

    test('binds a separate payloadDataLoader to each job request when populating restricted relations', async ({
      payload,
    }) => {
      payload.config.jobs.deleteJobOnComplete = false

      const userAEmail = 'job-isolation-a@payloadcms.com'
      const userBEmail = 'job-isolation-b@payloadcms.com'

      await payload.create({
        collection: 'users',
        data: {
          email: userAEmail,
          password: 'password123',
        },
        overrideAccess: true,
      })

      await payload.create({
        collection: 'users',
        data: {
          email: userBEmail,
          password: 'password123',
        },
        overrideAccess: true,
      })

      const noteB = await payload.create({
        collection: 'restricted-notes',
        data: {
          ownerEmail: userBEmail,
          secretText: 'secret-for-b',
        },
        overrideAccess: true,
      })

      await payload.create({
        collection: 'linked-items',
        data: {
          note: noteB.id,
          title: 'linked-to-note-b',
        },
        overrideAccess: true,
      })

      // Admin caller has read access to all restricted notes and initializes callerReq.payloadDataLoader.
      const callerReq = await createPayloadRequest({
        context: { jobTag: 'caller-admin' },
        payload,
        user,
      })

      const jobA = await payload.jobs.queue({
        input: {
          itemTitle: 'linked-to-note-b',
          tag: 'job-a',
          userEmail: userAEmail,
        },
        overrideAccess: true,
        task: 'ReadLinkedItemAsUser',
      })

      const jobB = await payload.jobs.queue({
        input: {
          itemTitle: 'linked-to-note-b',
          tag: 'job-b',
          userEmail: userBEmail,
        },
        overrideAccess: true,
        task: 'ReadLinkedItemAsUser',
      })

      const clearBarrier = setParallelJobBarrier(2)

      try {
        await payload.jobs.run({
          limit: 5,
          overrideAccess: true,
          req: callerReq,
          silent: true,
        })
      } finally {
        clearBarrier()
      }

      const [jobAAfter, jobBAfter] = await Promise.all([
        payload.findByID({
          id: jobA.id,
          collection: 'payload-jobs',
          overrideAccess: true,
        }),
        payload.findByID({
          id: jobB.id,
          collection: 'payload-jobs',
          overrideAccess: true,
        }),
      ])

      expect(jobAAfter.taskStatus?.ReadLinkedItemAsUser?.['1']?.output).toEqual({
        contextTag: 'job-a',
        populatedSecret: '',
      })
      expect(jobBAfter.taskStatus?.ReadLinkedItemAsUser?.['1']?.output).toEqual({
        contextTag: 'job-b',
        populatedSecret: 'secret-for-b',
      })

      expect(callerReq.user?.email).toBe(devUser.email)
      expect(callerReq.context.jobTag).toBe('caller-admin')
    })
  })
})
