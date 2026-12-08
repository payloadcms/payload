export function orderMergeDependencies({
  availableChangeIDs,
  dependencies,
  initiallyBlockedChangeIDs,
  selectedChangeIDs,
}: {
  availableChangeIDs?: ReadonlySet<string>
  dependencies: Map<string, Set<string>>
  initiallyBlockedChangeIDs: ReadonlySet<string>
  selectedChangeIDs: ReadonlySet<string>
}) {
  const blockedChangeIDs = new Set(initiallyBlockedChangeIDs)
  const orderedIDs = new Set<string>()
  let hasCycle = false

  const getFrame = (id: string) => ({ id, remaining: dependencies.get(id)?.values() })

  for (const changeID of selectedChangeIDs) {
    if (orderedIDs.has(changeID) || blockedChangeIDs.has(changeID)) {
      continue
    }

    const path = new Set([changeID])
    const stack = [getFrame(changeID)]
    while (stack.length) {
      const current = stack[stack.length - 1]!
      const next = current.remaining?.next()
      if (!next || next.done) {
        stack.pop()
        path.delete(current.id)
        orderedIDs.add(current.id)
        continue
      }

      const dependencyID = next.value
      // A document can refer to itself in the write that promotes it.
      if (
        dependencyID === current.id ||
        orderedIDs.has(dependencyID) ||
        availableChangeIDs?.has(dependencyID)
      ) {
        continue
      }

      const isCycle = path.has(dependencyID)
      if (isCycle || blockedChangeIDs.has(dependencyID) || !selectedChangeIDs.has(dependencyID)) {
        hasCycle ||= isCycle
        for (const id of path) {
          blockedChangeIDs.add(id)
        }
        break
      }

      path.add(dependencyID)
      stack.push(getFrame(dependencyID))
    }
  }

  return { blockedChangeIDs, hasCycle, orderedIDs }
}
