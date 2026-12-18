import type { PayloadRequest } from '../types/index.js'

import { generateDocumentKey } from '../utilities/generateDocumentKey.js'

type Completion = {
  action: 'delete' | 'trash'
  docKey: string
}

type HierarchyContext = {
  _payloadHierarchyOperation?: {
    active: Set<string>
    completed: Map<string, Awaited<PayloadRequest['transactionID']>>
  }
} & PayloadRequest['context']

function getCompletionKey({ action, docKey }: Completion): string {
  return `${action}:${docKey}`
}

/** Shares completed work across nested calls, recording the transaction that owns each entry. */
export function beginHierarchyOperation({ req }: { req: PayloadRequest }) {
  const context: HierarchyContext = req.context
  const existing = context._payloadHierarchyOperation
  const operation = existing ?? {
    active: new Set<string>(),
    completed: new Map<string, Awaited<PayloadRequest['transactionID']>>(),
  }
  const { active, completed } = operation
  context._payloadHierarchyOperation = operation

  return {
    active,
    close: () => {
      if (!existing) {
        delete context._payloadHierarchyOperation
        delete req.context._payloadHierarchyOperation
      }
    },
    createTrackingRollback: () => {
      const transactionID = req.transactionID
      if (transactionID === undefined || transactionID instanceof Promise) {
        return
      }
      return () => {
        for (const [key, owner] of completed) {
          if (owner === transactionID) {
            completed.delete(key)
          }
        }
      }
    },
    hasCompleted: (completion: Completion) => completed.has(getCompletionKey(completion)),
    recordCompleted: async (completion: Completion) => {
      const transactionID = await req.transactionID
      const key = getCompletionKey(completion)
      // Repeated work must retain its original owner, which may already have committed.
      if (!completed.has(key)) {
        completed.set(key, transactionID)
      }
    },
  }
}

/** Only an active cascade or bulk selection needs to remember a successful trash write. */
export async function recordHierarchyTrash({
  id,
  collectionSlug,
  req,
}: {
  collectionSlug: string
  id: number | string
  req: PayloadRequest
}) {
  if (req.context._payloadHierarchyOperation) {
    await beginHierarchyOperation({ req }).recordCompleted({
      action: 'trash',
      docKey: generateDocumentKey({ id, collectionSlug }),
    })
  }
}
