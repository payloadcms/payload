import { _internal_jobSystemGlobals, _internal_resetJobSystemGlobals } from 'payload'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { timeFreeze, timeTravel, waitUntilAutorunIsDone, withoutAutoRun } from './utilities.js'

let token: string

const { email, password } = devUser

_internal_jobSystemGlobals.shouldAutoRun = false
_internal_jobSystemGlobals.shouldAutoSchedule = false

test.suite(
  'Queues - scheduling, without automatic scheduling handling',
  { config: './config.schedules.ts' },
  () => {
    test.afterAll(async () => {
      // Ensure no new crons are scheduled
      _internal_jobSystemGlobals.shouldAutoRun = false
      _internal_jobSystemGlobals.shouldAutoSchedule = false
      // Wait 3 seconds to ensure all currently-running crons are done. If we shut down the db while a function is running, it can cause issues
      // Cron function runs may persist after a test has finished
      await wait(3000)
      _internal_resetJobSystemGlobals()
    })

    test.afterEach(() => {
      _internal_jobSystemGlobals.shouldAutoRun = false
      _internal_jobSystemGlobals.shouldAutoSchedule = false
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
      payload.config.jobs.deleteJobOnComplete = true
      _internal_jobSystemGlobals.shouldAutoRun = true
      _internal_jobSystemGlobals.shouldAutoSchedule = true
    })

    test('should preserve job statistics across scheduled queues', async ({ payload }) => {
      await withoutAutoRun(async () => {
        await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
        const first = await payload.find({
          collection: 'payload-jobs-stats',
          limit: 100,
          overrideAccess: true,
        })
        const autorunRow = first.docs.find(
          (doc) =>
            doc.queue === 'autorunSecond' && doc.kind === 'tasks' && doc.slug === 'EverySecond',
        )
        expect(autorunRow?.lastScheduledRun).toEqual(expect.any(String))

        await payload.jobs.handleSchedules({ queue: 'default' })
        const updated = await payload.find({
          collection: 'payload-jobs-stats',
          limit: 100,
          overrideAccess: true,
        })
        const autorunRowAfter = updated.docs.find(
          (doc) =>
            doc.queue === 'autorunSecond' && doc.kind === 'tasks' && doc.slug === 'EverySecond',
        )
        const defaultRowAfter = updated.docs.find(
          (doc) =>
            doc.queue === 'default' && doc.kind === 'tasks' && doc.slug === 'EverySecondMax2',
        )
        expect(autorunRowAfter?.lastScheduledRun).toBe(autorunRow?.lastScheduledRun)
        expect(defaultRowAfter?.lastScheduledRun).toEqual(expect.any(String))
      })
    })

    test('should not lose lastScheduledRun when multiple queues run handleSchedules concurrently', async ({
      payload,
    }) => {
      await withoutAutoRun(async () => {
        let prevAutorun = ''
        let prevDefault = ''

        for (let round = 0; round < 5; round++) {
          await wait(20)
          await Promise.all([
            payload.jobs.handleSchedules({ queue: 'autorunSecond' }),
            payload.jobs.handleSchedules({ queue: 'default' }),
          ])

          const stats = await payload.find({
            collection: 'payload-jobs-stats',
            limit: 100,
            overrideAccess: true,
          })
          const autorunRows = stats.docs.filter(
            (doc) =>
              doc.queue === 'autorunSecond' && doc.kind === 'tasks' && doc.slug === 'EverySecond',
          )
          const defaultRows = stats.docs.filter(
            (doc) =>
              doc.queue === 'default' && doc.kind === 'tasks' && doc.slug === 'EverySecondMax2',
          )

          expect(autorunRows).toHaveLength(1)
          expect(defaultRows).toHaveLength(1)

          const autorunRun = String(autorunRows[0]!.lastScheduledRun)
          const defaultRun = String(defaultRows[0]!.lastScheduledRun)
          expect(autorunRun >= prevAutorun).toBe(true)
          expect(defaultRun >= prevDefault).toBe(true)
          prevAutorun = autorunRun
          prevDefault = defaultRun
        }
      })
    })

    test('should handle monotonic updates and special characters in queue and slug names', async ({
      payload,
    }) => {
      await withoutAutoRun(async () => {
        const update = payload.db.updateJobStatsScheduledRun
        expect(update).toBeDefined()

        const queue = 'queue.with."quotes".$special'
        const slug = '__proto__.$task."v1"'
        const earlier = '2026-01-01T00:00:00.000Z'
        const later = '2026-06-01T00:00:00.000Z'

        await update!.call(payload.db, {
          kind: 'tasks',
          lastScheduledRun: later,
          queue,
          slug,
        })
        // An older timestamp must not regress lastScheduledRun.
        await update!.call(payload.db, {
          kind: 'tasks',
          lastScheduledRun: earlier,
          queue,
          slug,
        })

        const found = await payload.find({
          collection: 'payload-jobs-stats',
          limit: 10,
          overrideAccess: true,
          where: {
            and: [
              { queue: { equals: queue } },
              { kind: { equals: 'tasks' } },
              { slug: { equals: slug } },
            ],
          },
        })
        expect(found.totalDocs).toBe(1)
        expect(new Date(String(found.docs[0]!.lastScheduledRun)).toISOString()).toBe(later)
      })
    })

    test('can auto-schedule through local API and autorun jobs', async ({ payload }) => {
      // Do not call payload.jobs.queue() - the `EverySecond` task should be scheduled here
      await payload.jobs.handleSchedules({ queue: 'autorunSecond' })

      // Do not call payload.jobs.run{silent: true})

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(1)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second')
    })

    test('can auto-schedule through local API and autorun jobs when passing allQueues', async ({
      payload,
    }) => {
      // Do not call payload.jobs.queue() - the `EverySecond` task should be scheduled here
      await payload.jobs.handleSchedules({ queue: 'autorunSecond', allQueues: true })

      // Do not call payload.jobs.run{silent: true})

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(1)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second')
    })

    test('should not auto-schedule through local API and autorun jobs when not passing queue and schedule is not set on the default queue', async ({
      payload,
    }) => {
      // Do not call payload.jobs.queue() - the `EverySecond` task should be scheduled here
      await payload.jobs.handleSchedules()

      // Do not call payload.jobs.run{silent: true})

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(0)
    })

    test('can auto-schedule through handleSchedules REST API and autorun jobs', async ({
      payload,
      restClient,
    }) => {
      // Do not call payload.jobs.queue() - the `EverySecond` task should be scheduled here
      await restClient.GET('/payload-jobs/handle-schedules?queue=autorunSecond', {
        headers: {
          Authorization: `JWT ${token}`,
        },
      })

      // Do not call payload.jobs.run({silent: true})

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(1)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second')
    })

    test('can auto-schedule through run REST API and autorun jobs', async ({
      payload,
      restClient,
    }) => {
      // Do not call payload.jobs.queue() - the `EverySecond` task should be scheduled here
      await restClient.GET('/payload-jobs/run?silent=true&allQueues=true', {
        headers: {
          Authorization: `JWT ${token}`,
        },
      })

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(1)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second')
    })

    test('do not auto-schedule through run REST API when passing disableScheduling=true', async ({
      payload,
      restClient,
    }) => {
      // Do not call payload.jobs.queue() - the `EverySecond` task should be scheduled here
      await restClient.GET('/payload-jobs/run?silent=true&disableScheduling=true', {
        headers: {
          Authorization: `JWT ${token}`,
        },
      })

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(0)
    })

    test('ensure scheduler does not schedule more jobs than needed if executed sequentially', async ({
      payload,
    }) => {
      await withoutAutoRun(async () => {
        for (let i = 0; i < 3; i++) {
          await payload.jobs.handleSchedules({ allQueues: true })
        }
      })

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(1)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second')
    })

    test('ensure scheduler max-one-job condition, by default, ignores jobs not scheduled by scheduler', async ({
      payload,
    }) => {
      await withoutAutoRun(async () => {
        for (let i = 0; i < 2; i++) {
          await payload.jobs.queue({
            task: 'EverySecond',
            queue: 'autorunSecond',
            input: {
              message: 'This task runs every second',
            },
            overrideAccess: true,
          })
        }
        for (let i = 0; i < 3; i++) {
          await payload.jobs.handleSchedules({ allQueues: true })
        }
      })

      await waitUntilAutorunIsDone({
        payload,
        queue: 'autorunSecond',
        onlyScheduled: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(3)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second')
    })

    test('ensure scheduler max-one-job condition, respects jobs not scheduled by scheduler due to task setting onlyScheduled: false', async ({
      payload,
    }) => {
      timeFreeze()
      await withoutAutoRun(async () => {
        for (let i = 0; i < 2; i++) {
          await payload.jobs.queue({
            task: 'EverySecondMax2',
            input: {
              message: 'This task runs every second - max 2 per second',
            },
            overrideAccess: true,
          })
        }
        for (let i = 0; i < 3; i++) {
          await payload.jobs.handleSchedules({ queue: 'default' })
        }
      })

      timeTravel(20) // Advance time to satisfy the waitUntil of newly scheduled jobs

      await payload.jobs.run({
        limit: 100,
        silent: true,
        overrideAccess: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(2) // Would be 4 by default, if only scheduled jobs were respected in handleSchedules condition
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second - max 2 per second')
    })

    test('ensure scheduler does not schedule more jobs than needed if executed sequentially - max. 2 jobs configured', async ({
      payload,
    }) => {
      timeFreeze()
      for (let i = 0; i < 3; i++) {
        await payload.jobs.handleSchedules({ queue: 'default' })
      }

      // Advance time to satisfy the waitUntil of newly scheduled jobs
      timeTravel(20)

      // default queue is not scheduled to autorun
      await payload.jobs.run({
        silent: true,
        overrideAccess: true,
      })

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(2)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second - max 2 per second')
    })

    test('ensure job is scheduled every second', async ({ payload }) => {
      timeFreeze()
      for (let i = 0; i < 3; i++) {
        await withoutAutoRun(async () => {
          // Call it twice to test that it only schedules one
          await payload.jobs.handleSchedules({ allQueues: true })
          await payload.jobs.handleSchedules({ allQueues: true })
        })
        // Advance time to satisfy the waitUntil of newly scheduled jobs
        timeTravel(20)

        await waitUntilAutorunIsDone({
          payload,
          queue: 'autorunSecond',
          onlyScheduled: true,
        })
      }

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(3)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second')
    })

    test('ensure job is scheduled every second - max. 2 jobs configured', async ({ payload }) => {
      timeFreeze()

      for (let i = 0; i < 3; i++) {
        await withoutAutoRun(async () => {
          // Call it 3x to test that it only schedules two
          await payload.jobs.handleSchedules({ queue: 'default' })
          await payload.jobs.handleSchedules({ queue: 'default' })
          await payload.jobs.handleSchedules({ queue: 'default' })
        })

        // Advance time to satisfy the waitUntil of newly scheduled jobs
        timeTravel(20)

        // default queue is not scheduled to autorun => run manually
        await payload.jobs.run({
          silent: true,
          overrideAccess: true,
        })
      }

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        where: {
          title: {
            equals: 'This task runs every second - max 2 per second',
          },
        },
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(6)
      expect(allSimples?.docs?.[0]?.title).toBe('This task runs every second - max 2 per second')
    })

    test('should not auto-schedule through automatic crons if scheduler set to manual', async ({
      payload,
    }) => {
      // Autorun runs every second - so should definitely be done if we wait 2 seconds
      await new Promise((resolve) => setTimeout(resolve, 2000)) // Should not flake, as we are expecting nothing to happen

      const allSimples = await payload.find({
        collection: 'simple',
        limit: 100,
        overrideAccess: true,
      })

      expect(allSimples.totalDocs).toBe(0)
    })
  },
)
