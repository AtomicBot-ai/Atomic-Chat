import { useState, useRef, useLayoutEffect, type FormEvent } from 'react'
import { Loader2 } from '@/components/icons/lucide'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardItem } from '@/containers/Card'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { accountErrorMessage, accountLabel } from '@/lib/account'
import { useAccountStore } from '@/stores/account-store'
import { toAccountError } from '@/services/account/errors'
import type {
  AccountProfile as AccountProfileData,
  AccountUser,
} from '@/services/account/types'
import { AccountAvatar } from './AccountAvatar'

const NAME_MAX = 100

/**
 * Who is signed in: picture, display name (editable in place), email, and
 * signing out of this device.
 */
export function AccountProfile({
  user,
  profileError,
  onProfileUpdated,
}: {
  user: AccountUser
  /** Why `account_profile` failed, already worded. */
  profileError: string | null
  onProfileUpdated: (profile: AccountProfileData) => void
}) {
  const { t } = useTranslation()
  const account = useServiceHub().account()
  const setStatus = useAccountStore((state) => state.setStatus)

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)

  const editTrigger = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) editTrigger.current?.focus({ preventScroll: true })
    wasEditing.current = editing
  }, [editing])

  const startEditing = () => {
    setDraft(user.displayName ?? '')
    setNameError(null)
    setEditing(true)
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const name = draft.trim()
    if (name.length < 1 || name.length > NAME_MAX) {
      setNameError(t('account:profile.displayNameLength'))
      return
    }
    setSaving(true)
    setNameError(null)
    try {
      onProfileUpdated(await account.updateProfile(name))
      setEditing(false)
    } catch (raw) {
      setNameError(
        accountErrorMessage(t, toAccountError(raw), {
          invalid_request: 'account:profile.displayNameLength',
        })
      )
    } finally {
      setSaving(false)
    }
  }

  const signOut = async () => {
    setSigningOut(true)
    setSignOutError(null)
    try {
      setStatus(await account.logout())
    } catch (raw) {
      setSignOutError(accountErrorMessage(t, toAccountError(raw)))
      setSigningOut(false)
    }
  }

  return (
    <Card grouped title={t('account:profile.title')}>
      {/* Name and email are shown once, here; the name edits in place. */}
      <div className="account-device-row account-profile-row">
        <AccountAvatar
          user={user}
          className="size-10"
          fallbackClassName="text-base"
        />
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              className="flex flex-col gap-1.5"
              onSubmit={save}
              noValidate
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing || saving) return
                event.preventDefault()
                event.stopPropagation()
                setEditing(false)
              }}
            >
              <div className="account-inline-form account-name-form">
                <Input
                  aria-label={t('account:profile.displayName')}
                  value={draft}
                  maxLength={NAME_MAX}
                  autoFocus
                  aria-invalid={nameError !== null || undefined}
                  onChange={(event) => {
                    setDraft(event.target.value)
                    if (nameError) setNameError(null)
                  }}
                  disabled={saving}
                />
                <Button
                  type="submit"
                  size="sm"
                  className="shrink-0"
                  disabled={saving}
                >
                  {saving && <Loader2 className="animate-spin" />}
                  {t('account:profile.save')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  disabled={saving}
                  onClick={() => setEditing(false)}
                >
                  {t('account:profile.cancel')}
                </Button>
              </div>
              {nameError ? (
                <p role="alert" className="text-sm text-destructive">
                  {nameError}
                </p>
              ) : (
                <div className="account-device-detail">{user.email}</div>
              )}
            </form>
          ) : (
            <>
              <div
                className="account-device-label font-medium text-foreground"
                data-testid="account-name"
              >
                {accountLabel(user)}
              </div>
              <div className="account-device-detail">
                {user.displayName?.trim()
                  ? user.email
                  : t('account:profile.displayNameEmpty')}
              </div>
            </>
          )}
        </div>
        {!editing && (
          <Button
            variant="secondary"
            size="sm"
            className="account-device-actions shrink-0"
            ref={editTrigger}
            onClick={startEditing}
            aria-label={t('account:profile.editName')}
          >
            {t('account:profile.edit')}
          </Button>
        )}
      </div>

      {profileError && (
        <p role="alert" className="-mt-1 mb-3 text-sm text-destructive">
          {profileError}
        </p>
      )}

      <CardItem
        title={t('account:profile.signOut')}
        description={
          signOutError ? (
            <span role="alert" className="text-destructive">
              {signOutError}
            </span>
          ) : (
            t('account:profile.signOutDesc')
          )
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            className="min-w-20"
            disabled={signingOut}
            onClick={() => void signOut()}
          >
            {signingOut && <Loader2 className="animate-spin" />}
            {t('account:profile.signOut')}
          </Button>
        }
      />
    </Card>
  )
}
