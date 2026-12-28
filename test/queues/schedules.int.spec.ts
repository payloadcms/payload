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
      // Tests that freeze or move the job system's clock must not affect the next test
      _internal_jobSystemGlobals.getCurrentDate = () => new Date()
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
        const first = await payload.findGlobal({ slug: 'payload-jobs-stats', overrideAccess: true })
        expect(first.stats).toHaveProperty(
          'scheduledRuns.queues.autorunSecond.tasks.EverySecond.lastScheduledRun',
          expect.any(String),
        )

        await payload.jobs.handleSchedules({ queue: 'default' })
        const updated = await payload.findGlobal({
          slug: 'payload-jobs-stats',
          overrideAccess: true,
        })
        expect(updated).toMatchObject({ stats: first.stats })
        expect(updated.stats).toHaveProperty(
          'scheduledRuns.queues.default.tasks.EverySecondMax2.lastScheduledRun',
          expect.any(String),
        )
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

    test('ensure a short job is not queued twice for the same cron slot when scheduling and running are separate', async ({
      payload,
    }) => {
      // Regression test for #20327. A whole second in the near future, so cron slots are predictable.
      const base = Math.floor(Date.now() / 1000) * 1000 + 10_000
      const setNow = (offsetMs: number) => {
        const date = new Date(base + offsetMs)
        _internal_jobSystemGlobals.getCurrentDate = () => date
      }

      await withoutAutoRun(async () => {
        // Queues a job for the next slot
        setNow(400)
        const first = await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
        expect(first.queued).toHaveLength(1)

        // The job is still waiting => skipped. This must not move the schedule.
        setNow(900)
        const second = await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
        expect(second.skipped).toHaveLength(1)

        // The slot passes; the job runs, completes and is deleted
        setNow(1100)
        await payload.jobs.run({ overrideAccess: true, queue: 'autorunSecond', silent: true })

        // The next check must queue the following slot (base + 2s), not base + 1s again
        const third = await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
        expect(third.queued).toHaveLength(1)
        expect(third.queued[0]?.waitUntil?.getTime()).toBe(base + 2000)

        // Nothing is runnable yet, so the slot that already ran is not run a second time
        await payload.jobs.run({ overrideAccess: true, queue: 'autorunSecond', silent: true })

        const allSimples = await payload.find({
          collection: 'simple',
          limit: 100,
          overrideAccess: true,
        })

        expect(allSimples.totalDocs).toBe(1)
      })
    })

    test('ensure missed cron slots are not backfilled after the scheduler was down', async ({
      payload,
    }) => {
      const base = Math.floor(Date.now() / 1000) * 1000 + 10_000
      const setNow = (offsetMs: number) => {
        const date = new Date(base + offsetMs)
        _internal_jobSystemGlobals.getCurrentDate = () => date
      }

      await withoutAutoRun(async () => {
        setNow(400)
        await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
        setNow(1100)
        await payload.jobs.run({ overrideAccess: true, queue: 'autorunSecond', silent: true })

        // The scheduler was down for a minute. The next check should queue only the most recent
        // missed slot, not every slot that was missed in between.
        setNow(61_100)
        const result = await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
        expect(result.queued).toHaveLength(1)
        expect(result.queued[0]?.waitUntil?.getTime()).toBe(base + 61_000)

        // After that, the schedule continues from the slot that was queued
        await payload.jobs.run({ overrideAccess: true, queue: 'autorunSecond', silent: true })
        setNow(62_100)
        const next = await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
        expect(next.queued[0]?.waitUntil?.getTime()).toBe(base + 62_000)
      })
    })

    test('ensure a job runs on every cron slot when scheduling and running happen on the same tick', async ({
      payload,
    }) => {
      const base = Math.floor(Date.now() / 1000) * 1000 + 10_000
      const setNow = (offsetMs: number) => {
        const date = new Date(base + offsetMs)
        _internal_jobSystemGlobals.getCurrentDate = () => date
      }

      await withoutAutoRun(async () => {
        // Like autoRun with scheduling enabled: every tick schedules first, then runs
        for (const offset of [100, 1100, 2100, 3100]) {
          setNow(offset)
          await payload.jobs.handleSchedules({ queue: 'autorunSecond' })
          await payload.jobs.run({ overrideAccess: true, queue: 'autorunSecond', silent: true })
        }

        const allSimples = await payload.find({
          collection: 'simple',
          limit: 100,
          overrideAccess: true,
        })

        // Slots base + 1s, 2s and 3s each ran once. A slot that comes due while the previous job is
        // still pending must not be skipped.
        expect(allSimples.totalDocs).toBe(3)
      })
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
