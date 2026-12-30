import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useState } from 'react'
import {
  CreditCardIcon,
  FileTextIcon,
  LogInIcon,
  LogOutIcon,
  MailIcon,
  ShieldIcon,
  Trash2Icon,
  UserIcon,
} from 'lucide-react'

import { Alert } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { RoutePath } from '@/lib/router'
import { cn } from '@/lib/utils'
import { version } from '../../package.json'
import { errorMessage } from './api.ts'
import type { Account } from './auth.ts'
import type { BillingStatus } from './contracts.ts'
import { Dialog } from './Dialog.tsx'

interface AccountControlsProps {
  /** The signed-in account, null when signed out, or undefined while that is unknown. */
  account: Account | null | undefined
  /** Current subscription and usage allowance for a verified account. */
  billing?: BillingStatus | null
  /** Whether billing is enabled on this server. */
  billingEnabled?: boolean
  /** Whether the layout is narrow (opens a Settings dialog). */
  compact?: boolean
  /** Navigates to `/billing` inside the SPA. */
  onNavigate?: (to: RoutePath) => void
  /** Absent when the server has no accounts. */
  onSignIn: (() => void) | undefined
  onSignOut: () => void
  onResendVerification: () => void
  onDeleteAccount: () => Promise<void>
}

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** The sidebar's profile: a guest, or the signed-in account, with plan usage, links and actions. */
export function AccountControls({
  account,
  billing = null,
  billingEnabled = false,
  compact = false,
  onNavigate,
  onSignIn,
  onSignOut,
  onResendVerification,
  onDeleteAccount,
}: AccountControlsProps) {
  const [deleting, setDeleting] = useState(false)

  if (account === undefined) return null
  const isGuest = account === null || account.anonymous
  const activeBilling = !isGuest && account.verified && billing?.enabled ? billing : null
  const showBillingLink = billingEnabled || Boolean(activeBilling)
  const label = isGuest ? 'Guest' : (account.email ?? account.name ?? 'Signed in')
  const avatar = isGuest ? <UserIcon className="size-4" /> : label.slice(0, 1).toUpperCase()

  const navigateBilling = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    onNavigate('/billing')
  }

  return (
    <>
      <AccountMenu
        label={label}
        avatar={avatar}
        guest={isGuest}
        compact={compact}
        billing={activeBilling}
        showBillingLink={showBillingLink}
        onNavigateBilling={navigateBilling}
        isGuest={isGuest}
        verified={!isGuest && account.verified}
        onSignIn={onSignIn}
        onSignOut={onSignOut}
        onResendVerification={onResendVerification}
        onRequestDelete={() => setDeleting(true)}
      />
      {deleting && (
        <DeleteAccountDialog
          showBillingLink={showBillingLink}
          onNavigateBilling={navigateBilling}
          onDelete={onDeleteAccount}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  )
}

function PlanSummary({ billing, bordered = false }: { billing: BillingStatus; bordered?: boolean }) {
  const planName = billing.plan === 'pro' ? 'Pro' : 'Free'
  const usageText =
    billing.usage.limit === null
      ? 'Unlimited (fair-use)'
      : `${billing.usage.used} / ${billing.usage.limit} questions`

  return (
    <div
      className={cn(
        'flex flex-col gap-0.5 px-2 py-2',
        bordered && 'rounded-[10px] border border-border bg-card p-3',
      )}
    >
      <p
        className={cn(
          'text-[0.8125rem] font-semibold text-foreground',
          billing.plan === 'pro' && 'text-moss-gold',
        )}
        data-pro={billing.plan === 'pro' || undefined}
      >
        {planName} plan
      </p>
      <p className="text-xs text-muted-foreground">{usageText}</p>
      {billing.cancelAtPeriodEnd && billing.currentPeriodEnd && (
        <p className="text-xs text-muted-foreground">Ends {formatDate(billing.currentPeriodEnd)}</p>
      )}
    </div>
  )
}

function ProfileAvatar({ avatar, guest }: { avatar: ReactNode; guest: boolean }) {
  return (
    <Avatar size="sm" className="size-7 shrink-0 after:hidden" aria-hidden="true">
      <AvatarFallback
        data-guest={guest || undefined}
        className={cn(
          'text-xs font-semibold',
          guest ? 'bg-moss-selected text-muted-foreground' : 'bg-moss-primary-soft text-primary',
        )}
      >
        {avatar}
      </AvatarFallback>
    </Avatar>
  )
}

const settingsItemClass =
  'flex h-auto min-h-9 w-full justify-start gap-2 rounded-[6px] px-2 py-1.5 text-left text-[0.8125rem] font-normal text-foreground transition-colors hover:bg-moss-selected hover:text-foreground focus:bg-moss-selected focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring dark:hover:bg-moss-selected [&_svg]:size-4 [&_svg]:text-muted-foreground'

function handleSettingsMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')]
  if (!items.length) return
  const current = items.indexOf(document.activeElement as HTMLElement)
  event.preventDefault()
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : event.key === 'ArrowDown'
          ? (current + 1) % items.length
          : (current - 1 + items.length) % items.length
  items[next]?.focus()
}

/** The profile: opens a shadcn DropdownMenu on wide screens and a Settings Dialog on compact screens. */
function AccountMenu({
  label,
  avatar,
  guest = false,
  compact = false,
  billing,
  showBillingLink,
  onNavigateBilling,
  isGuest,
  verified,
  onSignIn,
  onSignOut,
  onResendVerification,
  onRequestDelete,
}: {
  label: string
  avatar: ReactNode
  guest?: boolean
  compact?: boolean
  billing: BillingStatus | null
  showBillingLink: boolean
  onNavigateBilling: (event: MouseEvent<HTMLAnchorElement>) => void
  isGuest: boolean
  verified: boolean
  onSignIn: (() => void) | undefined
  onSignOut: () => void
  onResendVerification: () => void
  onRequestDelete: () => void
}) {
  const [dialogOpen, setDialogOpen] = useState(false)
  const hasAccountActions = !isGuest || Boolean(onSignIn)

  useEffect(() => {
    if (!compact) setDialogOpen(false)
  }, [compact])

  const triggerClass =
    'flex w-full items-center justify-start gap-2 rounded-[10px] px-1.5 py-1.5 text-left text-[0.8125rem] font-medium text-foreground hover:bg-moss-hover hover:text-foreground aria-expanded:bg-moss-hover dark:hover:bg-moss-hover'

  if (compact) {
    return (
      <>
        <Button
          type="button"
          variant="ghost"
          className={triggerClass}
          onClick={() => setDialogOpen((value) => !value)}
          aria-haspopup="dialog"
          aria-expanded={dialogOpen}
          title={label}
        >
          <ProfileAvatar avatar={avatar} guest={guest} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </Button>

        {dialogOpen && (
          <Dialog title="Settings" onClose={() => setDialogOpen(false)}>
            <div
              className="flex flex-col gap-4"
              onClick={(event) => {
                if ((event.target as HTMLElement).closest('[role="menuitem"]')) setDialogOpen(false)
              }}
            >
              <div className="flex items-center gap-3 rounded-[10px] border border-border bg-card p-3">
                <ProfileAvatar avatar={avatar} guest={guest} />
                <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium">{label}</span>
              </div>

              {billing && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold tracking-[0.06em] uppercase text-moss-subtle">Plan</h3>
                  <PlanSummary billing={billing} bordered />
                </div>
              )}

              {hasAccountActions && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold tracking-[0.06em] uppercase text-moss-subtle">Account</h3>
                  <div
                    className="flex flex-col rounded-[10px] border border-border bg-card p-1"
                    role="menu"
                    aria-label="Account"
                    onKeyDown={handleSettingsMenuKeyDown}
                  >
                    {isGuest ? (
                      onSignIn ? (
                        <Button type="button" variant="ghost" role="menuitem" className={settingsItemClass} onClick={onSignIn}>
                          <LogInIcon /> Sign in to sync chats
                        </Button>
                      ) : null
                    ) : (
                      <>
                        {!verified && (
                          <Button
                            type="button"
                            variant="ghost"
                            role="menuitem"
                            className={settingsItemClass}
                            onClick={onResendVerification}
                          >
                            <MailIcon /> Resend verification email
                          </Button>
                        )}
                        <Button type="button" variant="ghost" role="menuitem" className={settingsItemClass} onClick={onSignOut}>
                          <LogOutIcon /> Sign out
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          role="menuitem"
                          className={cn(
                            settingsItemClass,
                            'text-destructive hover:bg-moss-danger-soft hover:text-destructive focus:bg-moss-danger-soft dark:hover:bg-moss-danger-soft [&_svg]:text-destructive',
                          )}
                          onClick={onRequestDelete}
                        >
                          <Trash2Icon /> Delete account…
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold tracking-[0.06em] uppercase text-moss-subtle">About</h3>
                <div
                  className="flex flex-col rounded-[10px] border border-border bg-card p-1"
                  role="menu"
                  aria-label="About"
                  onKeyDown={handleSettingsMenuKeyDown}
                >
                  {showBillingLink && (
                    <a
                      href="/billing"
                      role="menuitem"
                      className={cn(settingsItemClass, 'no-underline')}
                      onClick={(event) => {
                        onNavigateBilling(event)
                        setDialogOpen(false)
                      }}
                    >
                      <CreditCardIcon /> Plans &amp; billing
                    </a>
                  )}
                  <a
                    href="/terms"
                    target="_blank"
                    rel="noopener"
                    role="menuitem"
                    className={cn(settingsItemClass, 'no-underline')}
                  >
                    <FileTextIcon /> Terms of Use
                  </a>
                  <a
                    href="/privacy"
                    target="_blank"
                    rel="noopener"
                    role="menuitem"
                    className={cn(settingsItemClass, 'no-underline')}
                  >
                    <ShieldIcon /> Privacy Policy
                  </a>
                </div>
              </div>

              <div role="none" className="pt-1 text-center text-xs text-moss-subtle">
                v{version}
              </div>
            </div>
          </Dialog>
        )}
      </>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" className={triggerClass} title={label}>
          <ProfileAvatar avatar={avatar} guest={guest} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        aria-label="Account"
        aria-labelledby={undefined}
        className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-[10px] border border-border bg-popover p-1 text-popover-foreground shadow-[0_2px_8px_rgb(0_0_0_/_0.4),0_10px_28px_rgb(0_0_0_/_0.45)] ring-0"
      >
        {billing && (
          <>
            <PlanSummary billing={billing} />
            <DropdownMenuSeparator />
          </>
        )}

        {showBillingLink && (
          <DropdownMenuItem
            asChild
            className="min-h-9 rounded-[6px] px-2 text-[0.8125rem] focus:bg-moss-selected [&_svg]:text-muted-foreground"
          >
            <a href="/billing" onClick={onNavigateBilling}>
              <CreditCardIcon /> Plans &amp; billing
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          asChild
          className="min-h-9 rounded-[6px] px-2 text-[0.8125rem] focus:bg-moss-selected [&_svg]:text-muted-foreground"
        >
          <a href="/terms" target="_blank" rel="noopener">
            <FileTextIcon /> Terms of Use
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem
          asChild
          className="min-h-9 rounded-[6px] px-2 text-[0.8125rem] focus:bg-moss-selected [&_svg]:text-muted-foreground"
        >
          <a href="/privacy" target="_blank" rel="noopener">
            <ShieldIcon /> Privacy Policy
          </a>
        </DropdownMenuItem>

        {hasAccountActions && (
          <>
            <DropdownMenuSeparator />
            {isGuest ? (
              onSignIn ? (
                <DropdownMenuItem
                  onSelect={onSignIn}
                  className="min-h-9 rounded-[6px] px-2 text-[0.8125rem] focus:bg-moss-selected [&_svg]:text-muted-foreground"
                >
                  <LogInIcon /> Sign in to sync chats
                </DropdownMenuItem>
              ) : null
            ) : (
              <>
                {!verified && (
                  <DropdownMenuItem
                    onSelect={onResendVerification}
                    className="min-h-9 rounded-[6px] px-2 text-[0.8125rem] focus:bg-moss-selected [&_svg]:text-muted-foreground"
                  >
                    <MailIcon /> Resend verification email
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={onSignOut}
                  className="min-h-9 rounded-[6px] px-2 text-[0.8125rem] focus:bg-moss-selected [&_svg]:text-muted-foreground"
                >
                  <LogOutIcon /> Sign out
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={onRequestDelete}
                  className="min-h-9 rounded-[6px] px-2 text-[0.8125rem] text-destructive focus:bg-moss-danger-soft focus:text-destructive dark:focus:bg-moss-danger-soft"
                >
                  <Trash2Icon /> Delete account…
                </DropdownMenuItem>
              </>
            )}
          </>
        )}

        <div role="none" className="px-2 pt-1.5 pb-0.5 text-center text-xs text-moss-subtle">
          v{version}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DeleteAccountDialog({
  showBillingLink,
  onNavigateBilling,
  onDelete,
  onClose,
}: {
  showBillingLink: boolean
  onNavigateBilling: (event: MouseEvent<HTMLAnchorElement>) => void
  onDelete: () => Promise<void>
  onClose: () => void
}) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setWorking(true)
    setError(null)
    try {
      await onDelete()
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
      setWorking(false)
    }
  }

  return (
    <Dialog
      title="Delete your account?"
      description="This permanently deletes the account and every chat saved to it. It cannot be undone."
      onClose={() => {
        if (!working) onClose()
      }}
    >
      <p className="text-xs leading-[1.4] text-muted-foreground">
        If you have an active subscription, cancel it{' '}
        {showBillingLink ? (
          <a
            href="/billing"
            onClick={(event) => {
              onNavigateBilling(event)
              onClose()
            }}
          >
            in Plans &amp; billing
          </a>
        ) : (
          'on our website'
        )}{' '}
        first so it does not renew.
      </p>
      {error && (
        <Alert
          variant="destructive"
          className="rounded-[10px] border-moss-danger-border bg-moss-danger-soft px-3 py-2 text-[0.8125rem] text-destructive"
        >
          {error}
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          className="rounded-[10px] hover:bg-moss-selected"
          onClick={onClose}
          disabled={working}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          className="rounded-[10px] bg-destructive text-destructive-foreground hover:bg-moss-danger-hover dark:bg-destructive dark:hover:bg-moss-danger-hover"
          onClick={() => void confirm()}
          disabled={working}
        >
          {working ? 'Deleting…' : 'Delete account'}
        </Button>
      </div>
    </Dialog>
  )
}
