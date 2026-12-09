'use client'
import { useTabsField } from '@payloadcms/ui'
import React from 'react'

export const ActiveTabButton: React.FC = () => {
  const { setActiveTab } = useTabsField({ path: '_index-2' })

  return (
    <>
      <button id="open-named-tab" onClick={() => setActiveTab('tab')} type="button">
        Open named tab
      </button>
      <button
        onClick={() => setActiveTab('conditionalTab', { saveToPreferences: false })}
        type="button"
      >
        Open conditional tab
      </button>
    </>
  )
}
