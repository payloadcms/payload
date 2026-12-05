import type { ClientSession } from 'mongoose'
import type { PayloadRequest } from 'payload'

import type { MongooseAdapter } from '../index.js'

import { bindToTransaction, getSession } from './getSession.js'

/** The operation that is starting a transaction, or `true` once the transaction has started */
const transactionStarts = new WeakMap<ClientSession, Promise<unknown> | true>()

/**
 * `session.startTransaction()` only changes client state. The server learns about the
 * transaction from its first command, and until that command has a response, other commands on
 * the session fail: with `NoSuchTransaction` on driver 6, and with "Only servers in a sharded
 * cluster can start a new transaction at the active transaction number" on driver 7. Payload runs
 * field validation and hooks in parallel, so a `create` can do that.
 *
 * So the first operation on a transaction runs alone. Once one has succeeded, operations run
 * concurrently as usual.
 */
const waitForTransactionStart = <
  TOperation extends (this: MongooseAdapter, args: never) => Promise<unknown>,
>(
  operation: TOperation,
): TOperation => {
  const run = async function (
    this: MongooseAdapter,
    args: { req?: Partial<PayloadRequest> } | undefined,
  ) {
    // `args` is whatever the adapter was called with, which is what `operation` takes
    const runOperation = (operationArgs = args) => operation.call(this, operationArgs as never)
    const req = args?.req
    const session = req && (await getSession(this, req))

    if (!req || !session) {
      return runOperation()
    }

    let waited = false
    let start = transactionStarts.get(session)

    while (start instanceof Promise) {
      waited = true
      await start.catch(() => undefined)
      start = transactionStarts.get(session)
    }

    // If the operation before this one failed, its caller can end the transaction at any point
    // while this one runs. This one must then fail too, instead of running without it.
    const operationArgs = waited ? { ...args, req: bindToTransaction(req) } : args

    if (start) {
      return runOperation(operationArgs)
    }

    const result = runOperation(operationArgs)
    transactionStarts.set(session, result)

    try {
      const value = await result
      transactionStarts.set(session, true)
      return value
    } catch (error) {
      // It may have failed before sending anything, so the next operation runs alone too
      transactionStarts.delete(session)
      throw error
    }
  }

  // `run` takes the same arguments as `operation` and returns its result. TypeScript can't
  // express that for generic operations like `Find`, so the wrapper keeps the operation's type.
  return run as unknown as TOperation
}

/**
 * The operations that run commands on the transaction of their `req`. One of these must not call
 * another through `this`, or it waits for itself at the start of a transaction. `upsert` only
 * calls `updateOne`, so it's left out.
 */
const transactionOperations = [
  'count',
  'countGlobalVersions',
  'countVersions',
  'create',
  'createGlobal',
  'createGlobalVersion',
  'createVersion',
  'deleteMany',
  'deleteOne',
  'deleteVersions',
  'find',
  'findDistinct',
  'findGlobal',
  'findGlobalVersions',
  'findOne',
  'findVersions',
  'queryDrafts',
  'updateGlobal',
  'updateGlobalVersion',
  'updateJobs',
  'updateMany',
  'updateOne',
  'updateVersion',
] as const satisfies (keyof MongooseAdapter)[]

/** Makes the adapter's operations wait until a new transaction has started on the server. */
export const waitForTransactionStarts = (adapter: MongooseAdapter): MongooseAdapter =>
  Object.assign(
    adapter,
    Object.fromEntries(
      transactionOperations.map((name) => [name, waitForTransactionStart(adapter[name])]),
    ),
  )
