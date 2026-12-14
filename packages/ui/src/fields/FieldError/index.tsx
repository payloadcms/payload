'use client'

import type { GenericErrorProps } from 'payload'

import React, { useEffect, useState } from 'react'

import { Tooltip } from '../../elements/Tooltip/index.js'
import { useForm, useFormFields, useFormSubmitted } from '../../forms/Form/context.js'
import { useEditDepth } from '../../providers/EditDepth/index.js'
import { generateFieldID } from '../../utilities/generateFieldID.js'
import './index.css'

const baseClass = 'field-error'

export const FieldError: React.FC<GenericErrorProps> = (props) => {
  const {
    id,
    alignCaret = 'right',
    message: messageFromProps,
    path,
    showError: showErrorFromProps,
  } = props

  const hasSubmitted = useFormSubmitted()
  const { uuid } = useForm()
  const editDepth = useEditDepth()
  const field = useFormFields(([fields]) => (fields && fields?.[path]) || null)

  const { errorMessage, valid } = field || {}

  const message = messageFromProps || errorMessage
  const showMessage = showErrorFromProps || (hasSubmitted && valid === false)

  const shouldShowMessage = Boolean(showMessage && message?.length)
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => {
    setAnnouncement('')

    if (!shouldShowMessage) {
      return
    }

    // Let submission focus settle before announcing the detailed validation error.
    const timer = setTimeout(() => {
      if ('ariaNotify' in document && typeof document.ariaNotify === 'function') {
        document.ariaNotify(message, { priority: 'high' })
      } else {
        setAnnouncement(message)
      }
    }, 300)

    return () => clearTimeout(timer)
  }, [message, shouldShowMessage])

  return (
    <React.Fragment>
      <span aria-atomic="true" className={`${baseClass}__announcement sr-only`} role="alert">
        {announcement}
      </span>
      {shouldShowMessage && (
        <Tooltip
          alignCaret={alignCaret}
          className={baseClass}
          delay={0}
          id={id ?? generateFieldID(path, editDepth, uuid, 'field-error')}
          portal={false}
          position="top"
          role="tooltip"
          tabIndex={0}
        >
          {message}
        </Tooltip>
      )}
    </React.Fragment>
  )
}
