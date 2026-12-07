import type { Payload } from 'payload'

import { describe, expect, it } from 'vitest'

import { resendAdapter } from './index.js'

// A 1x1 PNG
const PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

/**
 * Real end-to-end checks against the live Resend API. Skipped unless RESEND_API_KEY
 * is set, so the default unit run and CI never hit the network.
 *
 * Run with:
 *   RESEND_API_KEY=re_xxx pnpm vitest run packages/email-resend/src/email-resend.int.spec.ts
 *
 * Uses Resend's sandbox identities, which require no domain verification:
 *   from:  onboarding@resend.dev
 *   to:    delivered@resend.dev  (also bounced@resend.dev / complained@resend.dev)
 *
 * The received-copy check also needs a sender on a domain verified in Resend (the sandbox
 * sender only delivers to the account's own address) and a testmail.app inbox to read from:
 *   RESEND_TEST_FROM=test@your-domain.com TESTMAIL_API_KEY=xxx TESTMAIL_NAMESPACE=xxx
 */
describe.skipIf(!process.env.RESEND_API_KEY)('email-resend (integration)', () => {
  const mockPayload = {} as unknown as Payload

  const adapter = (apiKey: string) =>
    resendAdapter({
      apiKey,
      defaultFromAddress: 'onboarding@resend.dev',
      defaultFromName: 'Payload Integration Test',
    })({ payload: mockPayload })

  it('should send a real email and return a Resend id', async () => {
    const result = (await adapter(process.env.RESEND_API_KEY!).sendEmail({
      from: 'Payload <onboarding@resend.dev>',
      subject: 'Payload email-resend integration test',
      text: 'This message was sent by the email-resend integration test.',
      to: 'delivered@resend.dev',
    })) as { id: string }

    expect(result.id).toEqual(expect.any(String))
    expect(result.id.length).toBeGreaterThan(0)
  })

  it('should throw a descriptive APIError for an invalid API key', async () => {
    // Exercises the real Resend error path end-to-end (JSON 401/403 body),
    // proving the adapter surfaces the reason instead of a JSON parse error.
    await expect(() =>
      adapter('re_invalid_key_for_testing').sendEmail({
        from: 'Payload <onboarding@resend.dev>',
        subject: 'Should fail',
        text: 'Should fail',
        to: 'delivered@resend.dev',
      }),
    ).rejects.toThrow(/Error sending email/)
  })

  it.skipIf(
    !process.env.RESEND_TEST_FROM ||
      !process.env.TESTMAIL_API_KEY ||
      !process.env.TESTMAIL_NAMESPACE,
  )(
    'should deliver a generated plain-text version and an inline image',
    async () => {
      const tag = `email-resend-${Date.now()}`

      await adapter(process.env.RESEND_API_KEY!).sendEmail({
        from: process.env.RESEND_TEST_FROM,
        subject: 'Payload email-resend received copy test',
        html: '<p>This message was sent by the email-resend integration test.</p><img src="cid:pixel" />',
        to: `${process.env.TESTMAIL_NAMESPACE}.${tag}@inbox.testmail.app`,
        attachments: [
          { filename: 'pixel.png', content: PIXEL_PNG, cid: 'pixel', contentType: 'image/png' },
        ],
      })

      // The live query waits until the message arrives
      const query = new URLSearchParams({
        apikey: process.env.TESTMAIL_API_KEY!,
        livequery: 'true',
        namespace: process.env.TESTMAIL_NAMESPACE!,
        tag,
      })
      const res = await fetch(`https://api.testmail.app/api/json?${query}`)
      const { emails } = (await res.json()) as {
        emails: [{ attachments: unknown[]; downloadUrl: string }]
      }

      // The raw message shows the parts Resend sent; a parsed text field can come from the HTML
      const raw = await (await fetch(emails[0].downloadUrl)).text()
      expect(raw).toMatch(/^content-type: text\/plain/im)
      expect(emails[0].attachments).toMatchObject([{ cid: 'pixel' }])
    },
    90_000,
  )
})
