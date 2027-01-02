/**
 * Finds the generated select types: those that `collectionsSelect` and `globalsSelect` name, and
 * those that these refer to, such as the select type of a block with an `interfaceName`.
 */
const getSelectTypeNames = ({
  compiledGeneratedTypes,
}: {
  compiledGeneratedTypes: string
}): Set<string> => {
  const interfaceBodies = new Map<string, string>()
  for (const [, name, body] of compiledGeneratedTypes.matchAll(
    /^export interface (\w+) \{(\}|\n[\s\S]*?^\})/gm,
  )) {
    interfaceBodies.set(name!, body!)
  }

  const selectTypeNames = new Set<string>()
  const addSelectType = (name: string) => {
    const body = interfaceBodies.get(name)
    if (body === undefined || selectTypeNames.has(name)) {
      return
    }
    selectTypeNames.add(name)
    for (const [, nestedName] of body.matchAll(/\bboolean\s*\|\s*(\w+)/g)) {
      addSelectType(nestedName!)
    }
  }

  for (const [, entries] of compiledGeneratedTypes.matchAll(
    /^ {2}(?:collections|globals)Select: \{\n([\s\S]*?)^ {2}\};/gm,
  )) {
    for (const [, name] of entries!.matchAll(/:\s*(\w+);/g)) {
      addSelectType(name!)
    }
  }

  return selectTypeNames
}

export const addSelectGenericsToGeneratedTypes = ({
  compiledGeneratedTypes,
}: {
  compiledGeneratedTypes: string
}) => {
  const modifiedLines: string[] = []
  const selectTypeNames = getSelectTypeNames({ compiledGeneratedTypes })

  let isCollectionsSelectToken = false
  let isSelectTypeToken = false

  for (const line of compiledGeneratedTypes.split('\n')) {
    let newLine = line
    if (line === `  collectionsSelect: {` || line === `  globalsSelect: {`) {
      isCollectionsSelectToken = true
    }

    if (isCollectionsSelectToken) {
      if (line === '  };') {
        isCollectionsSelectToken = false
      } else {
        // replace <posts: PostsSelect;> with <posts: PostsSelect<true> | PostsSelect<false;>
        newLine = line.replace(/(['"]?\w+['"]?):\s*(\w+);/g, (_, variable, type) => {
          return `${variable}: ${type}<false> | ${type}<true>;`
        })
      }
    }

    const interfaceName = line.match(/^export interface (\w+)/)?.[1]
    if (interfaceName) {
      isSelectTypeToken = selectTypeNames.has(interfaceName)
    }

    if (isSelectTypeToken) {
      if (line.startsWith('export interface')) {
        // add generic to the interface
        newLine = line.replace(/(export interface\s+\w+)(\s*\{)/g, '$1<T extends boolean = true>$2')
      } else {
        newLine = line
          // replace booleans with T on the line
          .replace(/(?<!\?)\bboolean\b/g, 'T')
          // replace interface names like CtaBlock to CtaBlock<T>
          .replace(
            /\b(\w+)\s*\|\s*(\w+)\b/g,
            (_match, left, right) => `${left} | ${right}<${left}>`,
          )

        if (line === '}') {
          isSelectTypeToken = false
        }
      }
    }

    modifiedLines.push(newLine)
  }

  return modifiedLines.join('\n')
}
