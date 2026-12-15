'use client'

import { ConfirmationModal } from '@payloadcms/ui/elements/ConfirmationModal'
import { Modal, useModal } from '@payloadcms/ui/elements/Modal'
import { Popup, PopupList } from '@payloadcms/ui/elements/Popup'
import { ModalContainer, ModalProvider } from '@payloadcms/ui/providers/Modal'
import React, { useMemo, useState } from 'react'

import { ShadowRoot } from './ShadowRoot/index.js'
import './index.css'

export function StandaloneModals({ isShadow = false }: { isShadow?: boolean }) {
  const content = (
    <ModalProvider>
      <Confirmation />
      <ModalContainer className="standalone-modal-container" />
    </ModalProvider>
  )

  return isShadow ? <ShadowRoot>{content}</ShadowRoot> : content
}

function Confirmation() {
  const { closeModal, openModal } = useModal()
  const [result, setResult] = useState('Waiting for confirmation')
  const [isNestedMenuMounted, setIsNestedMenuMounted] = useState(true)
  const [hasMountedNestedModal, setHasMountedNestedModal] = useState(false)
  const [shouldInertEditorBackground, setShouldInertEditorBackground] = useState(false)
  const [shouldTrapEditorFocus, setShouldTrapEditorFocus] = useState(false)
  const focusTrapOptions = useMemo(
    () => ({ isolateSubtrees: shouldInertEditorBackground }),
    [shouldInertEditorBackground],
  )

  return (
    <>
      <main className="standalone-modal-background">
        <h1>Standalone modals</h1>
        <button onClick={() => openModal('nonmodal-dialog')} type="button">
          Open nonmodal dialog
        </button>
        <button onClick={() => openModal('standalone-confirmation')} type="button">
          Open confirmation
        </button>
        <Popup
          button="Modal actions"
          onToggleOpen={() => setIsNestedMenuMounted(true)}
          popupType="menu"
          theme="auto"
        >
          {isNestedMenuMounted && (
            <Popup button="More modal actions" popupType="menu" theme="auto">
              <PopupList.Button
                onClick={() => {
                  openModal('standalone-confirmation')
                  setIsNestedMenuMounted(false)
                }}
              >
                Open confirmation from menu
              </PopupList.Button>
            </Popup>
          )}
        </Popup>
        <p role="status">{result}</p>
        <label htmlFor="inert-editor-background">Isolate editor background</label>
        <input
          checked={shouldInertEditorBackground}
          id="inert-editor-background"
          onChange={(event) => setShouldInertEditorBackground(event.target.checked)}
          type="checkbox"
        />
        <label htmlFor="trap-editor-focus">Trap editor focus</label>
        <input
          checked={shouldTrapEditorFocus}
          id="trap-editor-focus"
          onChange={(event) => setShouldTrapEditorFocus(event.target.checked)}
          type="checkbox"
        />
        <button
          onClick={() => setResult('Background activated')}
          onMouseEnter={() => setResult('Background hovered')}
          type="button"
        >
          Background action
        </button>
        <label htmlFor="background-title">Background title</label>
        <input defaultValue="Page title" id="background-title" />
      </main>
      <Modal
        className="nonmodal-dialog"
        closeOnBlur={false}
        focusTrapOptions={focusTrapOptions}
        id="custom-nonmodal-id"
        lockBodyScroll={false}
        slug="nonmodal-dialog"
        trapFocus={shouldTrapEditorFocus}
      >
        <h2>Nonmodal editor</h2>
        <button onClick={() => openModal('standalone-confirmation')} type="button">
          Open modal confirmation
        </button>
        <button onClick={() => closeModal('nonmodal-dialog')} type="button">
          Close nonmodal dialog
        </button>
        <label htmlFor="editor-value">Editor value</label>
        <input defaultValue="Original editor value" id="editor-value" />
        <button
          onClick={() => setShouldInertEditorBackground((shouldInert) => !shouldInert)}
          type="button"
        >
          Toggle background isolation
        </button>
        {(shouldInertEditorBackground || shouldTrapEditorFocus) && (
          <button
            onClick={() => {
              setShouldInertEditorBackground(false)
              setShouldTrapEditorFocus(false)
            }}
            type="button"
          >
            Allow background interaction
          </button>
        )}
      </Modal>
      {hasMountedNestedModal && (
        <Modal
          className="nonmodal-dialog"
          closeOnBlur={false}
          lockBodyScroll={false}
          slug="newer-modal-dialog"
        >
          <h2>Newer modal dialog</h2>
          <button onClick={() => closeModal('newer-modal-dialog')} type="button">
            Close newer modal dialog
          </button>
        </Modal>
      )}
      <ConfirmationModal
        body={
          <>
            <p>Confirm this action outside the admin.</p>
            <button onClick={() => openModal('nested-confirmation')} type="button">
              Open nested confirmation
            </button>
            <button
              onClick={() => {
                openModal('newer-modal-dialog')
                setHasMountedNestedModal(true)
              }}
              type="button"
            >
              Open newer modal dialog
            </button>
          </>
        }
        cancelLabel="Cancel action"
        confirmLabel="Confirm action"
        heading="Standalone confirmation"
        modalSlug="standalone-confirmation"
        onCancel={() => setResult('Cancelled')}
        onConfirm={() => setResult('Confirmed')}
      />
      <ConfirmationModal
        body="Confirm the nested action."
        cancelLabel="Cancel nested action"
        confirmLabel="Confirm nested action"
        heading="Nested confirmation"
        modalSlug="nested-confirmation"
        onConfirm={() => setResult('Nested action confirmed')}
      />
    </>
  )
}
