import { httpStatus } from '../utilities/httpStatus.js'

/** @deprecated Use `instanceof APIError` instead of name comparison. */
export const APIErrorName = 'APIError'

/**
 * Static key holding a fixed id for each Payload error class. A production build can bundle more
 * than one copy of `payload`, e.g. Next.js gives API routes and server actions their own copy,
 * while the Payload instance is shared between them. Errors then come from a different copy
 * than the class they are checked against, so `APIError[Symbol.hasInstance]` compares these ids
 * when the prototype check fails.
 */
export const errorClassId: unique symbol = Symbol.for('payload.errorClassId')

class ExtendableError<TData extends object = { [key: string]: unknown }> extends Error {
  data: TData

  isOperational: boolean

  isPublic: boolean

  status: number

  constructor(message: string, status: number, data: TData, isPublic: boolean) {
    super(message, {
      // show data in cause
      cause: data,
    })
    this.message = message
    this.status = status
    this.data = data
    this.isPublic = isPublic
    this.isOperational = true // This is required since bluebird 4 doesn't append it anymore.
    Error.captureStackTrace(this, this.constructor)
  }
}

/**
 * Class representing an API error.
 *
 * Every error class sets `this.name` explicitly rather than reading `this.constructor.name`, as
 * minifiers rename classes and can inline them as anonymous class expressions, which would leave
 * `name` mangled or empty in production builds. Subclasses should do the same.
 * @extends ExtendableError
 */
export class APIError<
  TData extends null | object = { [key: string]: unknown } | null,
  // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
> extends ExtendableError<TData> {
  static readonly [errorClassId]: string = 'APIError'

  /**
   * Creates an API error.
   * @param {string} message - Error message.
   * @param {number} status - HTTP status code of error.
   * @param {object} data - response data to be returned.
   * @param {boolean} isPublic - Whether the message should be visible to user or not.
   */
  constructor(
    message: string,
    status: number = httpStatus.INTERNAL_SERVER_ERROR,
    data: TData = null!,
    isPublic?: boolean,
  ) {
    super(
      message,
      status,
      data,
      typeof isPublic === 'boolean' ? isPublic : status !== httpStatus.INTERNAL_SERVER_ERROR,
    )
    this.name = 'APIError'
  }

  /**
   * Falls back to comparing `errorClassId` along the instance's class chain, so `instanceof`
   * works for errors created by another bundled copy of `payload`. Only classes that define their
   * own id take part, so a subclass without one never matches its parent's instances.
   */
  static override [Symbol.hasInstance](instance: unknown): boolean {
    if (Function.prototype[Symbol.hasInstance].call(this, instance)) {
      return true
    }
    if (!Object.hasOwn(this, errorClassId) || typeof instance !== 'object' || instance === null) {
      return false
    }
    const id = (this as unknown as Record<typeof errorClassId, unknown>)[errorClassId]
    let proto: unknown = Object.getPrototypeOf(instance)
    while (proto) {
      const ctor = Object.hasOwn(proto, 'constructor')
        ? (proto as { constructor: unknown }).constructor
        : undefined
      if (
        typeof ctor === 'function' &&
        Object.hasOwn(ctor, errorClassId) &&
        (ctor as unknown as Record<typeof errorClassId, unknown>)[errorClassId] === id
      ) {
        return true
      }
      proto = Object.getPrototypeOf(proto)
    }
    return false
  }
}
