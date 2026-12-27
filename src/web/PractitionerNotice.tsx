import { useState } from 'react'

import { readMigratedStorage, writeStorage } from '@/lib/storage'
import { Dialog } from './Dialog.tsx'
import { LegalLinks } from './Legal.tsx'

export const NOTICE_KEY = 'HomoeoLM.practitioner-notice'
const LEGACY_NOTICE_KEYS = ['HomeoRemedica.practitioner-notice', 'homeoremedica.practitioner-notice'] as const

function acknowledged(): boolean {
  try {
    return readMigratedStorage(localStorage, NOTICE_KEY, LEGACY_NOTICE_KEYS) !== null
  } catch {
    return false
  }
}

/** Historical reference disclaimer, shown until this browser has acknowledged it. */
export function PractitionerNotice() {
  const [open, setOpen] = useState(() => !acknowledged())
  if (!open) return null

  const acknowledge = () => {
    try {
      writeStorage(localStorage, NOTICE_KEY, new Date().toISOString(), LEGACY_NOTICE_KEYS)
    } catch {
      // Not remembering only costs the notice showing again on the next visit.
    }
    setOpen(false)
  }

  return (
    <Dialog title="Historical reference only" onClose={acknowledge}>
      <p>
        HomoeoLM is a reference tool for classical homoeopathic texts. It is not intended for self-treatment or
        medical advice.
      </p>
      <p>
        Do not enter personal details, such as names, contact details, ID numbers or anything else that identifies
        anyone. Ask questions in general terms.
      </p>
      <p>
        By using HomoeoLM, you agree to the <LegalLinks />.
      </p>
      <div className="dialog-actions">
        <button type="button" className="button button-primary" onClick={acknowledge} data-autofocus>
          I understand
        </button>
      </div>
    </Dialog>
  )
}
