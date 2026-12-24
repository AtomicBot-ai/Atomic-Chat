import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { Dialog as PiRequest } from '@/lib/pi/protocol'
import { answerPi, permission } from '@/stores/pi-agent-store'

export function PiInteractionDialog({
  threadId,
  request,
}: {
  threadId: string
  request: PiRequest
}) {
  const { t } = useTranslation('chat')
  const rule = permission(request)
  const [input, setInput] = useState(request.prefill ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const responding = useRef(false)

  async function respond(value?: string, remember = false) {
    if (responding.current) return
    responding.current = true
    setBusy(true)
    setError('')
    try {
      await answerPi(threadId, request, value, remember)
    } catch (reason) {
      responding.current = false
      setBusy(false)
      setError(String(reason))
    }
  }

  const title = rule
    ? t('agentApproval.title')
    : request.title || t('pi.inputRequired')
  const Field = request.method === 'editor' ? Textarea : Input
  const dismiss = () => void respond(rule ? 'Deny' : undefined)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss()
      }}
    >
      <DialogContent
        data-testid="pi-interaction-dialog"
        showCloseButton={false}
        className="sm:max-w-lg lg:max-w-lg xl:max-w-lg"
        onKeyDown={(event) => {
          if (
            rule &&
            event.key === 'Enter' &&
            (event.metaKey || event.ctrlKey)
          ) {
            event.preventDefault()
            void respond('Allow')
          }
        }}
      >
        <DialogHeader className="min-w-0">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          {(rule || request.message) && (
            <DialogDescription className="whitespace-pre-wrap wrap-anywhere">
              {rule ? rule.tool : request.message}
            </DialogDescription>
          )}
          {rule?.overwrite && (
            <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
              {t('pi.overwriteWarning')}
            </p>
          )}
        </DialogHeader>
        {rule ? (
          <pre className="min-w-0 max-h-52 overflow-auto whitespace-pre-wrap break-all rounded-md bg-secondary p-2 text-xs">
            {JSON.stringify(rule.input, null, 2)}
          </pre>
        ) : request.method === 'input' || request.method === 'editor' ? (
          <Field
            aria-label={title}
            placeholder={request.placeholder}
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
        ) : (
          request.method === 'select' && (
            <div className="grid min-w-0 gap-2">
              {request.options?.map((option) => (
                <Button
                  className="h-auto justify-start whitespace-normal text-left wrap-anywhere"
                  variant="outline"
                  key={option}
                  disabled={busy}
                  onClick={() => void respond(option)}
                >
                  {option}
                </Button>
              ))}
            </div>
          )
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive wrap-anywhere">
            {error}
          </p>
        )}
        <DialogFooter className="sm:flex-wrap">
          <Button variant="ghost" size="sm" disabled={busy} onClick={dismiss}>
            {rule ? t('agentApproval.deny') : t('common:cancel')}
          </Button>
          {rule ? (
            <>
              {rule.scope && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-auto min-w-0 max-w-full whitespace-normal wrap-anywhere"
                  disabled={busy}
                  onClick={() => void respond('Allow scope', true)}
                >
                  {t(
                    rule.scope.kind === 'site'
                      ? 'pi.allowSite'
                      : 'pi.allowScript'
                  )}{' '}
                  · {rule.scope.target}
                </Button>
              )}
              {rule.scope?.kind !== 'script' && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void respond('Allow', true)}
                >
                  {t('agentApproval.alwaysAllow')}
                </Button>
              )}
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void respond('Allow')}
              >
                {t('agentApproval.approveOnce')}
              </Button>
            </>
          ) : (
            request.method !== 'select' && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void respond(request.method === 'confirm' ? 'Allow' : input)
                }
              >
                {t('pi.confirm')}
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
