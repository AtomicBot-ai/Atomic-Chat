import { TEMPORARY_CHAT_ID } from '@/constants/chat'
import { localStorageKey } from '@/constants/localStorage'
import { readTaskMarks, saveTaskMarks } from '@/lib/chat-task-marks'
import { describe, expect, it, afterEach } from 'vitest'
import { composeQuotedReply, readQuotedReply } from '@/lib/quoted-reply'
import { newUserThreadContent } from '@/lib/completion'
import { extractFilesFromPrompt } from '@/lib/fileMetadata'
import { convertThreadMessageToUIMessage } from '@/lib/messages'
import { CHAT_FIND_LIMIT, findChatRanges } from '@/lib/chat-find'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('replying to a selected fragment', () => {
  it('includes the exact fragment in the model input and restores the question for display', () => {
    const quote = {
      text: 'A line\n\nSecond **line**',
      messageId: 'assistant-1',
    }
    const text = composeQuotedReply('Can you clarify?', quote)
    expect(text).toBe('> A line\n> \n> Second **line**\n\nCan you clarify?')
    const metadata = { quoted_reply: quote }
    expect(readQuotedReply(text, metadata)).toEqual({
      quote,
      question: 'Can you clarify?',
    })
    expect(
      readQuotedReply('Edited without the quote', metadata)
    ).toBeUndefined()
  })
  it('keeps literal tags and attachments intact when reopening a quoted message', () => {
    const quote = { text: 'Example: <think>...</think>', messageId: 'original' }
    const question = 'What does this do?'
    const stored = newUserThreadContent(
      'thread',
      composeQuotedReply(question, quote),
      [{ type: 'document', name: 'notes.txt', id: 'notes', fileType: 'txt' }]
    )
    stored.metadata = { ...stored.metadata, quoted_reply: quote }
    const reloaded = convertThreadMessageToUIMessage(stored)
    const part = reloaded.parts[0]
    expect(part.type).toBe('text')
    if (part.type !== 'text') throw new Error('Expected the entire user prompt')
    const { files, cleanPrompt } = extractFilesFromPrompt(part.text)
    expect(files[0].name).toBe('notes.txt')
    expect(readQuotedReply(cleanPrompt, reloaded.metadata)).toEqual({
      quote,
      question,
    })
  })

  it('preserves long selected passages instead of silently truncating context', () => {
    const text = 'Selected text. '.repeat(1000)
    expect(composeQuotedReply('Question', { text, messageId: 'a' })).toContain(
      text.trim()
    )
    expect(composeQuotedReply('Question')).toBe('Question')
  })
})

describe('find within the conversation', () => {
  const render = () => {
    const root = document.createElement('div')
    root.innerHTML =
      '<div data-message-id="one"><div data-chat-selectable><p>Project <strong>Form</strong> [a+b]. FORM?</p><button>Project Form</button><pre><code>const form = 1</code></pre></div><div data-message-actions>FORM</div></div><div data-message-id="two"><div data-chat-selectable>Another FORM</div></div>'
    document.body.append(root)
    return root
  }
  it('finds a phrase split by formatting and searches code, while excluding controls', () => {
    const root = render()
    expect(
      findChatRanges(root, 'project form').map((r) => r.toString())
    ).toEqual(['Project Form'])
    expect(findChatRanges(root, 'form')).toHaveLength(4)
  })
  it('respects paragraph boundaries, hidden controls and the match limit', () => {
    const root = render()
    root.querySelector('[data-chat-selectable]')!.innerHTML =
      '<p>End</p><p>Start</p><span hidden>secret</span><p>' +
      'hit '.repeat(CHAT_FIND_LIMIT + 10) +
      '</p>'
    expect(findChatRanges(root, 'EndStart')).toHaveLength(0)
    expect(findChatRanges(root, 'secret')).toHaveLength(0)
    expect(findChatRanges(root, 'hit')).toHaveLength(CHAT_FIND_LIMIT)
  })

  it('treats regex punctuation literally and handles empty/no-match queries', () => {
    const root = render()
    expect(findChatRanges(root, '[a+b]').map((r) => r.toString())).toEqual([
      '[a+b]',
    ])
    expect(findChatRanges(root, 'FORM?').map((r) => r.toString())).toEqual([
      'FORM?',
    ])
    expect(findChatRanges(root, '  ')).toEqual([])
    expect(findChatRanges(root, 'not present')).toEqual([])
  })
})

describe('local checklist overrides', () => {
  it('isolates threads, stores only changed items and skips temporary chats', () => {
    saveTaskMarks('first', { item: true })
    saveTaskMarks('second', { item: false })
    saveTaskMarks(TEMPORARY_CHAT_ID, { item: true })
    expect(readTaskMarks('first')).toEqual({ item: true })
    expect(readTaskMarks('second')).toEqual({ item: false })
    expect(
      localStorage.getItem(localStorageKey.chatTaskPrefix + TEMPORARY_CHAT_ID)
    ).toBeNull()
    saveTaskMarks('first', {})
    expect(
      localStorage.getItem(localStorageKey.chatTaskPrefix + 'first')
    ).toBeNull()
    saveTaskMarks('second', {})
  })
})
