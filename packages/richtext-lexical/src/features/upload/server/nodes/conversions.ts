// This file contains functions used to convert dom elements to upload or pending upload lexical nodes. It requires the actual node
// creation functions to be passed in to stay compatible with both client and server code.
import type { DOMConversionOutput } from 'lexical'

import { generateObjectIdHex } from 'payload/shared'

import type { $createUploadNode } from '../../client/nodes/UploadNode.js'
import type { Internal_UploadData } from '../schema.js'
import type { $createUploadServerNode } from './UploadNode.js'

export function isGoogleDocCheckboxImg(img: HTMLImageElement): boolean {
  return (
    img.parentElement != null &&
    img.parentElement.tagName === 'LI' &&
    img.previousSibling === null &&
    img.getAttribute('aria-roledescription') === 'checkbox'
  )
}

export function $convertUploadElement(
  domNode: HTMLImageElement,
  $createNode: typeof $createUploadNode | typeof $createUploadServerNode,
): DOMConversionOutput | null {
  if (domNode.hasAttribute('data-lexical-pending-upload-form-id')) {
    const formID = domNode.getAttribute('data-lexical-pending-upload-form-id')

    if (formID != null) {
      const node = $createNode({
        data: {
          pending: {
            formID,
            src: domNode.getAttribute('src') || '',
          },
        } as Internal_UploadData,
      })
      return { node }
    }
  }
  if (
    domNode.hasAttribute('data-lexical-upload-relation-to') &&
    domNode.hasAttribute('data-lexical-upload-id')
  ) {
    let id: null | number | string = domNode.getAttribute('data-lexical-upload-id')
    const relationTo = domNode.getAttribute('data-lexical-upload-relation-to')

    if (id != null && relationTo != null) {
      if (String(Number(id)) === id) {
        id = Number(id)
      }
      const node = $createNode({
        data: {
          fields: {},
          relationTo,
          value: id,
        },
      })
      return { node }
    }
  }

  // Create pending UploadNode. Auto-Upload functionality will then be handled by the node transform
  const node = $createNode({
    data: {
      pending: {
        formID: generateObjectIdHex(),
        src: domNode.getAttribute('src') || '',
      },
    } as Internal_UploadData,
  })

  return { node }
}
