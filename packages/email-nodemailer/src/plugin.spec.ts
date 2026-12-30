import type { Transporter } from 'nodemailer'
import type { Payload } from 'payload'
import { describe, beforeEach, it, expect, Mock, vitest } from 'vitest'

import nodemailer from 'nodemailer'

import type { NodemailerAdapterArgs } from './index.js'

import { nodemailerAdapter } from './index.js'

const defaultArgs: NodemailerAdapterArgs = {
  defaultFromAddress: 'test@test.com',
  defaultFromName: 'Test',
}

const mockPayload = {} as Payload

describe('email-nodemailer', () => {
  it('should use the default from address when the message from address is blank', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true })
    const sendMail = vitest.spyOn(transport, 'sendMail')
    const adapter = await nodemailerAdapter({
      ...defaultArgs,
      skipVerify: true,
      transport,
    })

    await adapter({ payload: mockPayload }).sendEmail({
      from: '',
      subject: 'Test email',
      to: 'recipient@test.com',
    })

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Test <test@test.com>',
      }),
    )
  })

  it('should use the message from address when one is provided', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true })
    const sendMail = vitest.spyOn(transport, 'sendMail')
    const adapter = await nodemailerAdapter({
      ...defaultArgs,
      skipVerify: true,
      transport,
    })

    await adapter({ payload: mockPayload }).sendEmail({
      from: 'Custom Sender <custom@test.com>',
      subject: 'Test email',
      to: 'recipient@test.com',
    })

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Custom Sender <custom@test.com>',
      }),
    )
  })

  describe('transport verification', () => {
    let mockedVerify: Mock<Transporter['verify']>
    let mockTransport: Transporter

    beforeEach(() => {
      mockedVerify = vitest.fn()
      mockTransport = nodemailer.createTransport({
        name: 'existing-transport',
        // eslint-disable-next-line @typescript-eslint/require-await, @typescript-eslint/no-misused-promises
        send: async (mail) => {
          // eslint-disable-next-line no-console
          console.log('mock send', mail)
        },
        verify: mockedVerify,
        version: '0.0.1',
      })
    })

    it('should be invoked when skipVerify = false', async () => {
      await nodemailerAdapter({
        ...defaultArgs,
        skipVerify: false,
        transport: mockTransport,
      })

      expect(mockedVerify.mock.calls).toHaveLength(1)
    })

    it('should be invoked when skipVerify is undefined', async () => {
      await nodemailerAdapter({
        ...defaultArgs,
        skipVerify: false,
        transport: mockTransport,
      })

      expect(mockedVerify.mock.calls).toHaveLength(1)
    })

    it('should not be invoked when skipVerify = true', async () => {
      await nodemailerAdapter({
        ...defaultArgs,
        skipVerify: true,
        transport: mockTransport,
      })

      expect(mockedVerify.mock.calls).toHaveLength(0)
    })
  })

  describe('mock ethereal account', () => {
    const clearMockTransportCache = () => {
      Reflect.deleteProperty(globalThis, Symbol.for('payload.email-nodemailer.mockTransport'))
    }

    it('should create the mock account once and retry after a failed creation', async () => {
      const createTestAccount = vitest
        .spyOn(nodemailer, 'createTestAccount')
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValue({
          pass: 'pass',
          user: 'user',
          web: 'https://ethereal.email/message/test',
        } as never)
      vitest.spyOn(console, 'info').mockImplementation(() => undefined)

      try {
        await expect(nodemailerAdapter({ ...defaultArgs, skipVerify: true })).rejects.toThrow(
          'Unable to create Nodemailer test account. Error: boom',
        )

        await nodemailerAdapter({ ...defaultArgs, skipVerify: true })
        await nodemailerAdapter({ ...defaultArgs, skipVerify: true })

        expect(createTestAccount).toHaveBeenCalledTimes(2)
      } finally {
        vitest.restoreAllMocks()
      }
    })

    it('should share a pending mock creation between concurrent callers', async () => {
      clearMockTransportCache()
      let resolveCreate: (value: unknown) => void = () => undefined
      const createTestAccount = vitest
        .spyOn(nodemailer, 'createTestAccount')
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveCreate = resolve as (value: unknown) => void
            }),
        )
        .mockResolvedValue({
          pass: 'pass',
          user: 'user',
          web: 'https://ethereal.email/message/test',
        } as never)
      vitest.spyOn(console, 'info').mockImplementation(() => undefined)

      try {
        const first = nodemailerAdapter({ ...defaultArgs, skipVerify: true })
        const second = nodemailerAdapter({ ...defaultArgs, skipVerify: true })

        resolveCreate({
          pass: 'pass',
          user: 'user',
          web: 'https://ethereal.email/message/test',
        })

        await first
        await second

        expect(createTestAccount).toHaveBeenCalledTimes(1)
      } finally {
        vitest.restoreAllMocks()
        clearMockTransportCache()
      }
    })

    it('should not clear a newer retry when a late rejection handler runs', async () => {
      clearMockTransportCache()
      let rejectCreate: (reason?: unknown) => void = () => undefined
      const createTestAccount = vitest
        .spyOn(nodemailer, 'createTestAccount')
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectCreate = reject as (reason?: unknown) => void
            }),
        )
        .mockResolvedValue({
          pass: 'pass',
          user: 'user',
          web: 'https://ethereal.email/message/test',
        } as never)
      vitest.spyOn(console, 'info').mockImplementation(() => undefined)
      vitest.spyOn(console, 'error').mockImplementation(() => undefined)

      try {
        const first = nodemailerAdapter({ ...defaultArgs, skipVerify: true })
        const cache = (globalThis as Record<symbol, { transport?: Promise<unknown> }>)[
          Symbol.for('payload.email-nodemailer.mockTransport')
        ]
        let retry: Promise<unknown> | undefined
        cache?.transport?.catch(() => {
          retry = nodemailerAdapter({ ...defaultArgs, skipVerify: true })
        })
        const second = nodemailerAdapter({ ...defaultArgs, skipVerify: true })

        const firstRejection = expect(first).rejects.toThrow(
          'Unable to create Nodemailer test account. Error: boom',
        )
        const secondRejection = expect(second).rejects.toThrow(
          'Unable to create Nodemailer test account. Error: boom',
        )

        rejectCreate(new Error('boom'))

        await firstRejection
        await secondRejection
        expect(retry).toBeDefined()
        await retry
        await nodemailerAdapter({ ...defaultArgs, skipVerify: true })

        expect(createTestAccount).toHaveBeenCalledTimes(2)
      } finally {
        vitest.restoreAllMocks()
        clearMockTransportCache()
      }
    })

    it('should reuse the cached mock account after a fresh module load', async () => {
      clearMockTransportCache()
      const createTestAccount = vitest.spyOn(nodemailer, 'createTestAccount').mockResolvedValue({
        pass: 'pass',
        user: 'user',
        web: 'https://ethereal.email/message/test',
      } as never)
      vitest.spyOn(console, 'info').mockImplementation(() => undefined)

      try {
        await nodemailerAdapter({ ...defaultArgs, skipVerify: true })
        expect(createTestAccount).toHaveBeenCalledTimes(1)

        vitest.resetModules()
        const freshNodemailer = (await import('nodemailer')).default
        const freshCreateTestAccount = vitest
          .spyOn(freshNodemailer, 'createTestAccount')
          .mockResolvedValue({
            pass: 'pass',
            user: 'user',
            web: 'https://ethereal.email/message/test',
          } as never)
        const freshAdapter = (await import('./index.js')).nodemailerAdapter
        expect(freshAdapter).not.toBe(nodemailerAdapter)
        freshCreateTestAccount.mockClear()

        await freshAdapter({ ...defaultArgs, skipVerify: true })

        expect(freshCreateTestAccount).not.toHaveBeenCalled()
      } finally {
        vitest.restoreAllMocks()
        clearMockTransportCache()
      }
    })
  })

  describe('sendEmail', () => {
    it('should send the message ID string when inReplyTo is an address object', async () => {
      const transport = nodemailer.createTransport({ jsonTransport: true })
      const sendMail = vitest.spyOn(transport, 'sendMail')
      const adapter = await nodemailerAdapter({ ...defaultArgs, skipVerify: true, transport })

      await adapter({ payload: {} as never }).sendEmail({
        inReplyTo: { address: '<original@example.com>', name: 'Original' },
        to: 'to@example.com',
      })

      expect(sendMail.mock.calls[0]?.[0]).toMatchObject({ inReplyTo: '<original@example.com>' })
    })

    it('should keep the transport default inReplyTo when the message omits it', async () => {
      const transport = nodemailer.createTransport(
        { jsonTransport: true },
        { inReplyTo: '<default@example.com>' },
      )
      const adapter = await nodemailerAdapter({ ...defaultArgs, skipVerify: true, transport })

      const info = (await adapter({ payload: {} as never }).sendEmail({
        to: 'to@example.com',
      })) as { message: string }

      expect(JSON.parse(info.message)).toMatchObject({ inReplyTo: '<default@example.com>' })
    })
  })
})
