import type { EmailAdapter, SendEmailOptions } from 'payload'

import { APIError } from 'payload'

export type ResendAdapterArgs = {
  apiKey: string
  defaultFromAddress: string
  defaultFromName: string
  /**
   * Returns the `Idempotency-Key` to send with this email. If a retry uses the
   * same key and the same email, Resend doesn't send it again. If the email changed,
   * Resend returns a 409. Resend keeps keys for 24 hours. Return `undefined` to send
   * without a key. An empty key throws, so a broken key can't send without protection.
   *
   * @see https://resend.com/docs/dashboard/emails/idempotency-keys
   */
  getIdempotencyKey?: (args: { message: SendEmailOptions }) => string | undefined
  /**
   * Override all emails to be sent to this address.
   * Useful for testing.
   */
  overrideRecipientAddress?: string
}

type ResendAdapter = EmailAdapter<ResendResponse>

type ResendError = {
  message: string
  name: string
  statusCode: number
}

type ResendResponse = { id: string } | ResendError

/**
 * Email adapter for [Resend](https://resend.com) REST API
 */
export const resendAdapter = (args: ResendAdapterArgs): ResendAdapter => {
  const { apiKey, defaultFromAddress, defaultFromName } = args

  const adapter: ResendAdapter = () => ({
    name: 'resend-rest',
    defaultFromAddress,
    defaultFromName,
    sendEmail: async (message) => {
      const modifiedMessage = {
        ...message,
        ...(args.overrideRecipientAddress ? { to: args.overrideRecipientAddress } : {}),
      }

      // Map the Payload email options to Resend email options
      const sendEmailOptions = mapPayloadEmailToResendEmail(
        modifiedMessage,
        defaultFromAddress,
        defaultFromName,
      )

      const idempotencyKey = args.getIdempotencyKey?.({ message })

      if (idempotencyKey?.trim() === '') {
        throw new APIError('Error sending email: getIdempotencyKey returned an empty key', 400)
      }

      const res = await fetch('https://api.resend.com/emails', {
        body: JSON.stringify(sendEmailOptions),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        method: 'POST',
      })

      // Read the body as text first so a non-JSON response (e.g. an edge/CDN
      // "Origin is disallowed" page, an empty body, or an HTML error page) does
      // not surface as an opaque JSON parse error and hide the real failure.
      const rawBody = await res.text()

      let data: ResendResponse | undefined
      if (rawBody) {
        try {
          data = JSON.parse(rawBody) as ResendResponse
        } catch {
          // Body was not JSON — fall through to the error handling below.
        }
      }

      if (res.ok && data && 'id' in data) {
        return data
      }

      const errorData = data && 'statusCode' in data ? data : undefined
      const statusCode = errorData?.statusCode || res.status || 500
      let formattedError = 'Error sending email'

      if (errorData?.name && errorData?.message) {
        formattedError += `: ${errorData.name} - ${errorData.message}`
      } else if (rawBody) {
        // No structured error shape — include the raw body so the underlying
        // reason (e.g. "Origin is disallowed") reaches the caller.
        formattedError += ` - ${rawBody}`
      }

      throw new APIError(formattedError, statusCode)
    },
  })

  return adapter
}

function mapPayloadEmailToResendEmail(
  message: SendEmailOptions,
  defaultFromAddress: string,
  defaultFromName: string,
): ResendSendEmailOptions {
  return {
    // Required
    from: mapFromAddress(message.from, defaultFromName, defaultFromAddress),
    subject: message.subject ?? '',
    to: mapAddresses(message.to),

    // Other To fields
    bcc: mapAddresses(message.bcc),
    cc: mapAddresses(message.cc),
    reply_to: mapAddresses(message.replyTo),

    // Optional
    attachments: mapAttachments(message.attachments),
    headers: mapHeaders(message.headers),
    html: message.html?.toString() || '',
    text: message.text?.toString() || '',
  }
}

function mapFromAddress(
  address: SendEmailOptions['from'],
  defaultFromName: string,
  defaultFromAddress: string,
): ResendSendEmailOptions['from'] {
  if (!address) {
    return `${defaultFromName} <${defaultFromAddress}>`
  }

  if (Array.isArray(address)) {
    const first = address[0]

    if (!first) {
      return `${defaultFromName} <${defaultFromAddress}>`
    }

    return typeof first === 'string' ? first : `${first.name} <${first.address}>`
  }

  if (typeof address === 'string') {
    return address
  }

  return `${address.name} <${address.address}>`
}

function mapAddresses(addresses: SendEmailOptions['to']): ResendSendEmailOptions['to'] {
  if (!addresses) {
    return ''
  }

  if (typeof addresses === 'string') {
    return addresses
  }

  if (Array.isArray(addresses)) {
    return addresses.map((address) => (typeof address === 'string' ? address : address.address))
  }

  return [addresses.address]
}

function mapAttachments(
  attachments: SendEmailOptions['attachments'],
): ResendSendEmailOptions['attachments'] {
  if (!attachments) {
    return []
  }

  return attachments.map((attachment): Attachment => {
    if (!attachment.filename) {
      throw new APIError('Attachment is missing filename', 400)
    }

    if (!attachment.content && !attachment.path) {
      throw new APIError('Attachment is missing both content and path', 400)
    }

    // When both content and path are provided, content takes priority; path is ignored.
    if (attachment.path && !attachment.content) {
      const path = typeof attachment.path === 'string' ? attachment.path : attachment.path.href
      return {
        filename: attachment.filename,
        path,
      }
    }

    if (typeof attachment.content === 'string') {
      return {
        content: attachment.content,
        filename: attachment.filename,
      }
    }

    if (attachment.content instanceof Buffer) {
      return {
        content: attachment.content,
        filename: attachment.filename,
      }
    }

    throw new APIError('Attachment content must be a string or a buffer', 400)
  })
}

function mapHeaders(headers: SendEmailOptions['headers']): Record<string, string> | undefined {
  if (!headers) {
    return undefined
  }

  // Array-of-objects form: [{ key: string; value: string }, ...]
  if (Array.isArray(headers)) {
    return headers.reduce<Record<string, string>>((acc, { key, value }) => {
      acc[key] = value
      return acc
    }, {})
  }

  // Object form: { [key: string]: string | string[] | { prepared: boolean; value: string } }
  return Object.entries(headers).reduce<Record<string, string>>((acc, [key, value]) => {
    if (typeof value === 'string') {
      acc[key] = value
    } else if (Array.isArray(value)) {
      acc[key] = value.join(', ')
    } else {
      acc[key] = value.value
    }
    return acc
  }, {})
}

type ResendSendEmailOptions = {
  /**
   * Filename and content of attachments (max 40mb per email)
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  attachments?: Attachment[]
  /**
   * Blind carbon copy recipient email address. For multiple addresses, send as an array of strings.
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  bcc?: string | string[]

  /**
   * Carbon copy recipient email address. For multiple addresses, send as an array of strings.
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  cc?: string | string[]
  /**
   * Sender email address. To include a friendly name, use the format `"Your Name <sender@domain.com>"`
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  from: string
  /**
   * Custom headers to add to the email.
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  headers?: Record<string, string>
  /**
   * The HTML version of the message.
   *
   * @link https://resend.com/api-reference/emails/send-email#body-parameters
   */
  html?: string
  /**
   * Reply-to email address. For multiple addresses, send as an array of strings.
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  reply_to?: string | string[]
  /**
   * Email subject.
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  subject: string
  /**
   * Email tags
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  tags?: Tag[]
  /**
   * The plain text version of the message.
   *
   * @link https://resend.com/api-reference/emails/send-email#body-parameters
   */
  text?: string
  /**
   * Recipient email address. For multiple addresses, send as an array of strings. Max 50.
   *
   * @link https://resend.com/docs/api-reference/emails/send-email#body-parameters
   */
  to: string | string[]
}

type Attachment = {
  /** Content of an attached file. */
  content?: Buffer | string
  /** Name of attached file. */
  filename?: false | string | undefined
  /** Path where the attachment file is hosted */
  path?: string
}

export type Tag = {
  /**
   * The name of the email tag. It can only contain ASCII letters (a–z, A–Z), numbers (0–9), underscores (_), or dashes (-). It can contain no more than 256 characters.
   */
  name: string
  /**
   * The value of the email tag. It can only contain ASCII letters (a–z, A–Z), numbers (0–9), underscores (_), or dashes (-). It can contain no more than 256 characters.
   */
  value: string
}
