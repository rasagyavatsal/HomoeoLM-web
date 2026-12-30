import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { readStorage, writeStorage } from '@/lib/storage'
import { Dialog } from './Dialog.tsx'
import { LegalLinks } from './Legal.tsx'

export const NOTICE_KEY = 'HomoeoLM.practitioner-notice'

function acknowledged(): boolean {
  try {
    return readStorage(localStorage, NOTICE_KEY) !== null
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
      writeStorage(localStorage, NOTICE_KEY, new Date().toISOString())
    } catch {
      // Not remembering only costs the notice showing again on the next visit.
    }
    setOpen(false)
  }

  return (
    <Dialog title="Historical reference only" onClose={acknowledge}>
      <p className="text-[0.9375rem] leading-[1.45] text-foreground">
        HomoeoLM is a reference tool for classical homoeopathic texts. It is not intended for self-treatment or
        medical advice.
      </p>
      <p className="text-[0.9375rem] leading-[1.45] text-foreground">
        Do not enter personal details, such as names, contact details, ID numbers or anything else that identifies
        anyone. Ask questions in general terms.
      </p>
      <p className="text-[0.9375rem] leading-[1.45] text-foreground">
        By using HomoeoLM, you agree to the <LegalLinks />.
      </p>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          className="rounded-[10px] bg-primary font-medium text-primary-foreground hover:bg-moss-primary-hover"
          onClick={acknowledge}
          data-autofocus
        >
          I understand
        </Button>
      </div>
    </Dialog>
  )
}
