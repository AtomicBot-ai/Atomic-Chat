import type { Dialog } from './protocol'
import {
  questionDialog,
  validQuestions,
} from '../../../../src-tauri/src/core/pi_agent/extension/questions'
export {
  readAnswers,
  validQuestions,
} from '../../../../src-tauri/src/core/pi_agent/extension/questions'
export type {
  Answer,
  Question,
} from '../../../../src-tauri/src/core/pi_agent/extension/questions'

export function dialogQuestions(dialog?: Dialog) {
  if (dialog?.method !== 'input' || dialog.title !== questionDialog) return
  try {
    const value: unknown = JSON.parse(dialog.placeholder ?? '')
    if (validQuestions(value)) return value
  } catch {
    /* Leave unrecognized requests to the standard Pi dialog. */
  }
}
