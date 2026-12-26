import { beforeEach, describe, expect, it } from 'vitest'
import { TEMPORARY_CHAT_ID } from '@/constants/chat'
import { localStorageKey } from '@/constants/localStorage'
import {
  readingPositions,
  useConversationLayout,
} from '../conversation-layout-store'

const layout = useConversationLayout.getState

describe('open conversations', () => {
  beforeEach(() => {
    useConversationLayout.setState({
      ids: [],
      split: null,
      focusedSide: 'left',
    })
    layout().open('left')
    layout().open('right')
  })

  it('stores the order of unique saved chats without writing reading positions or drafts', () => {
    layout().open('left')
    layout().open(TEMPORARY_CHAT_ID)
    layout().open('third')
    layout().reorder('left', 'right', true)
    layout().reorder('third', 'right', false)
    layout().reorder('third', 'unknown', true)
    layout().move('right', 'right', 'left')
    expect(layout().ids).toEqual(['third', 'right', 'left'])
    expect(
      JSON.parse(localStorage.getItem(localStorageKey.conversationTabs)!)
    ).toEqual(layout().ids)
  })

  it('changes only the focused pane and preserves the split across agent tabs', () => {
    layout().move('right', 'right', 'left')
    layout().open('agent', true)
    expect(layout().split).toEqual({ left: 'left', right: 'right' })
    layout().open('third')
    expect(layout().split).toEqual({ left: 'left', right: 'third' })
    layout().open('left')
    layout().open('right')
    expect(layout().split).toEqual({ left: 'right', right: 'third' })
    layout().move('right', 'right')
    expect(layout().split).toEqual({ left: 'third', right: 'right' })
  })

  it('discards the split when one of its tabs closes or its thread is deleted', () => {
    layout().open('extra')
    layout().move('right', 'right', 'left')
    layout().close('extra')
    expect(layout().split).toBeTruthy()
    layout().close('right')
    expect(layout().split).toBeNull()
    layout().open('right')
    layout().move('left', 'left', 'right')
    readingPositions.set('right', 120)
    layout().retain({ left: { id: 'left' } as Thread })
    expect(layout().ids).toEqual(['left'])
    expect(layout().split).toBeNull()
    expect(readingPositions.has('right')).toBe(false)
  })
})
