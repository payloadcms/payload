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
 * concurrently as usual. An operation that doesn't have to wait is called synchronously, so it
 * reads its session at the same point as it would without this wrapper.
 */
const waitForTransactionStart = <
  TOperation extends (this: MongooseAdapter, args: never) => Promise<unknown>,
>(
  operation: TOperation,
): TOperation => {
  const run = function (
    this: MongooseAdapter,
    args: { req?: Partial<PayloadRequest> } | undefined,
  ): Promise<unknown> {
    // `args` is whatever the adapter was called with, which is what `operation` takes
    const runOperation = (operationArgs = args) => operation.call(this, operationArgs as never)

    const startTransaction = (session: ClientSession, result: Promise<unknown>) => {
      transactionStarts.set(session, result)

      return result.then(
        (value) => {
          transactionStarts.set(session, true)
          return value
        },
        (error: unknown) => {
          // It may have failed before sending anything, so the next operation runs alone too
          transactionStarts.delete(session)
          throw error
        },
      )
    }

    const waitForStart = async (session: ClientSession, boundReq: Partial<PayloadRequest>) => {
      let start = transactionStarts.get(session)

      while (start instanceof Promise) {
        await start.catch(() => undefined)

        // Throws if the transaction has ended meanwhile, so waiters fail right away instead of each
        // running its operation first, one after another
        await getSession(this, boundReq)

        // Read this after the last `await`, so that only one waiter can find it empty and claim it
        start = transactionStarts.get(session)
      }

      const boundArgs = { ...args, req: boundReq }

      return start ? runOperation(boundArgs) : startTransaction(session, runOperation(boundArgs))
    }

    const dispatch = (transactionID: number | string | undefined) => {
      const req = args?.req
      const session = req && transactionID ? this.sessions[transactionID] : undefined

      if (
        !req ||
        !transactionID ||
        !session?.inTransaction() ||
        transactionStarts.get(session) === true
      ) {
        return runOperation()
      }

      if (!transactionStarts.has(session)) {
        return startTransaction(session, runOperation())
      }

      // If the operation before this one fails, its caller can end the transaction, and remove it
      // from `req`, before or while this one runs. Bind this one to the transaction now, so it
      // fails then instead of running without it.
      return waitForStart(session, bindToTransaction({ req, transactionID }))
    }

    const transactionID = args?.req?.transactionID

    return transactionID instanceof Promise ? transactionID.then(dispatch) : dispatch(transactionID)
  }

  // `run` takes the same arguments as `operation` and returns its result. TypeScript can't
  // express that for generic operations like `Find`, so the wrapper keeps the operation's type.
  return run as unknown as TOperation
}

/**
 * The operations that run commands on the transaction of their `req`. One of these must not call
 * another through `this` after an `await`, or it waits for itself at the start of a transaction.
 * `upsert` only calls `updateOne`, so it doesn't need wrapping.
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
