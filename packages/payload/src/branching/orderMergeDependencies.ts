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
  // An unselected target blocks the merge even if another dependency is part of a cycle.
  for (const [changeID, dependencyIDs] of dependencies) {
    for (const dependencyID of dependencyIDs) {
      if (!selectedChangeIDs.has(dependencyID) && !availableChangeIDs?.has(dependencyID)) {
        blockedChangeIDs.add(changeID)
        break
      }
    }
  }
  const hasUnavailableDependencies = blockedChangeIDs.size > 0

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

      if (path.has(dependencyID) || blockedChangeIDs.has(dependencyID)) {
        for (const id of path) {
          blockedChangeIDs.add(id)
        }
        break
      }

      path.add(dependencyID)
      stack.push(getFrame(dependencyID))
    }
  }

  return {
    blockedChangeIDs,
    isBlockedOnlyByCycle: !hasUnavailableDependencies && blockedChangeIDs.size > 0,
    orderedIDs,
  }
}
