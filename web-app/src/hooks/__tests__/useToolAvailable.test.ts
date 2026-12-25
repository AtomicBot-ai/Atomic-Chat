import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useToolAvailable } from '../useToolAvailable'
import type { MCPTool } from '@/types/completion'

// Mock constants
vi.mock('@/constants/localStorage', () => ({
  localStorageKey: {
    toolAvailability: 'tool-availability-settings',
  },
}))

// Mock zustand persist
vi.mock('zustand/middleware', () => ({
  persist: (fn: any) => fn,
  createJSONStorage: () => ({
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  }),
}))

describe('useToolAvailable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset store state to defaults
    useToolAvailable.setState({
      disabledTools: {},
      defaultDisabledTools: [],
    })
  })

  it('should initialize with default values', () => {
    const { result } = renderHook(() => useToolAvailable())

    expect(result.current.disabledTools).toEqual({})
    expect(result.current.defaultDisabledTools).toEqual([])
    expect(typeof result.current.setToolDisabledForThread).toBe('function')
    expect(typeof result.current.isToolDisabled).toBe('function')
    expect(typeof result.current.getDisabledToolsForThread).toBe('function')
    expect(typeof result.current.setDefaultDisabledTools).toBe('function')
    expect(typeof result.current.getDefaultDisabledTools).toBe('function')
    expect(typeof result.current.initializeThreadTools).toBe('function')
  })

  describe('setToolDisabledForThread', () => {
    it('should disable a tool for a thread', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
      })

      expect(result.current.disabledTools['thread-1']).toContain(
        'server-1::tool-a'
      )
    })

    it('should enable a tool for a thread', () => {
      const { result } = renderHook(() => useToolAvailable())

      // First disable the tool
      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
      })

      expect(result.current.disabledTools['thread-1']).toContain(
        'server-1::tool-a'
      )

      // Then enable the tool
      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          true
        )
      })

      expect(result.current.disabledTools['thread-1']).not.toContain(
        'server-1::tool-a'
      )
    })

    it('should handle multiple tools for same thread', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-b',
          false
        )
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-c',
          false
        )
      })

      expect(result.current.disabledTools['thread-1']).toEqual([
        'server-1::tool-a',
        'server-1::tool-b',
        'server-1::tool-c',
      ])
    })

    it('should handle multiple threads independently', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
        result.current.setToolDisabledForThread(
          'thread-2',
          'server-1',
          'tool-b',
          false
        )
        result.current.setToolDisabledForThread(
          'thread-3',
          'server-1',
          'tool-c',
          false
        )
      })

      expect(result.current.disabledTools['thread-1']).toEqual([
        'server-1::tool-a',
      ])
      expect(result.current.disabledTools['thread-2']).toEqual([
        'server-1::tool-b',
      ])
      expect(result.current.disabledTools['thread-3']).toEqual([
        'server-1::tool-c',
      ])
    })

    it('should not duplicate a tool disabled twice', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
      })

      expect(result.current.disabledTools['thread-1']).toEqual([
        'server-1::tool-a',
      ])
    })

    it("starts a thread's first switch from the defaults it was running on", () => {
      // Without its own entry the thread reads the defaults; its first switch
      // must copy them, not drop them.
      useToolAvailable.setState({ defaultDisabledTools: ['server-1::tool-a'] })
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-b',
          false
        )
      })

      expect(result.current.disabledTools['thread-1']).toEqual([
        'server-1::tool-a',
        'server-1::tool-b',
      ])
      expect(result.current.defaultDisabledTools).toEqual(['server-1::tool-a'])
    })
  })

  describe('bulk switches', () => {
    it('disables and enables many tools of a thread in one write', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolsDisabledForThread(
          'thread-1',
          ['s::a', 's::b', 's::c'],
          true
        )
      })
      expect(result.current.disabledTools['thread-1']).toEqual([
        's::a',
        's::b',
        's::c',
      ])

      act(() => {
        result.current.setToolsDisabledForThread(
          'thread-1',
          ['s::a', 's::c'],
          false
        )
      })
      expect(result.current.disabledTools['thread-1']).toEqual(['s::b'])
    })

    it('edits the defaults the same way', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultToolsDisabled(['s::a', 's::b'], true)
        result.current.setDefaultToolsDisabled(['s::a'], false)
      })

      expect(result.current.defaultDisabledTools).toEqual(['s::b'])
      expect(result.current.disabledTools).toEqual({})
    })

    it('should handle enabling tool that was not disabled', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          true
        )
      })

      expect(result.current.disabledTools['thread-1']).toEqual([])
    })
  })

  describe('isToolDisabled', () => {
    it('should return false for enabled tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      const isDisabled = result.current.isToolDisabled(
        'thread-1',
        'server-1',
        'tool-a'
      )
      expect(isDisabled).toBe(false)
    })

    it('should return true for disabled tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
      })

      const isDisabled = result.current.isToolDisabled(
        'thread-1',
        'server-1',
        'tool-a'
      )
      expect(isDisabled).toBe(true)
    })

    it('should use default disabled tools for new threads', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools(['server-1::tool-default'])
      })

      const isDisabled = result.current.isToolDisabled(
        'new-thread',
        'server-1',
        'tool-default'
      )
      expect(isDisabled).toBe(true)
    })

    it('should return false for tools not in default disabled list', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools(['server-1::tool-default'])
      })

      const isDisabled = result.current.isToolDisabled(
        'new-thread',
        'server-1',
        'tool-other'
      )
      expect(isDisabled).toBe(false)
    })

    it('should prioritize thread-specific settings over defaults', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools(['server-1::tool-default'])
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-default',
          true
        )
      })

      const isDisabled = result.current.isToolDisabled(
        'thread-1',
        'server-1',
        'tool-default'
      )
      expect(isDisabled).toBe(false)
    })
  })

  describe('getDisabledToolsForThread', () => {
    it('should return empty array for thread with no disabled tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      const disabledTools = result.current.getDisabledToolsForThread('thread-1')
      expect(disabledTools).toEqual([])
    })

    it('should return disabled tools for thread', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-a',
          false
        )
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-b',
          false
        )
      })

      const disabledTools = result.current.getDisabledToolsForThread('thread-1')
      expect(disabledTools).toEqual(['server-1::tool-a', 'server-1::tool-b'])
    })

    it('should return default disabled tools for new threads', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools([
          'server-1::tool-default-1',
          'server-1::tool-default-2',
        ])
      })

      const disabledTools =
        result.current.getDisabledToolsForThread('new-thread')
      expect(disabledTools).toEqual([
        'server-1::tool-default-1',
        'server-1::tool-default-2',
      ])
    })

    it('should return thread-specific tools on top of the defaults they started from', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools(['server-1::tool-default'])
        result.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-specific',
          false
        )
      })

      const disabledTools = result.current.getDisabledToolsForThread('thread-1')
      expect(disabledTools).toEqual([
        'server-1::tool-default',
        'server-1::tool-specific',
      ])

      // Later default changes no longer reach a thread that has its own copy.
      act(() => {
        result.current.setDefaultDisabledTools([])
      })
      expect(result.current.getDisabledToolsForThread('thread-1')).toEqual([
        'server-1::tool-default',
        'server-1::tool-specific',
      ])
    })
  })

  describe('setDefaultDisabledTools', () => {
    it('should set default disabled tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools([
          'server-1::tool-1',
          'server-1::tool-2',
          'server-1::tool-3',
        ])
      })

      expect(result.current.defaultDisabledTools).toEqual([
        'server-1::tool-1',
        'server-1::tool-2',
        'server-1::tool-3',
      ])
    })

    it('should replace existing default disabled tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools([
          'server-1::tool-1',
          'server-1::tool-2',
        ])
      })

      expect(result.current.defaultDisabledTools).toEqual([
        'server-1::tool-1',
        'server-1::tool-2',
      ])

      act(() => {
        result.current.setDefaultDisabledTools([
          'server-1::tool-3',
          'server-1::tool-4',
        ])
      })

      expect(result.current.defaultDisabledTools).toEqual([
        'server-1::tool-3',
        'server-1::tool-4',
      ])
    })

    it('should handle empty array', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools(['server-1::tool-1'])
      })

      expect(result.current.defaultDisabledTools).toEqual(['server-1::tool-1'])

      act(() => {
        result.current.setDefaultDisabledTools([])
      })

      expect(result.current.defaultDisabledTools).toEqual([])
    })
  })

  describe('getDefaultDisabledTools', () => {
    it('should return default disabled tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools([
          'server-1::tool-1',
          'server-1::tool-2',
        ])
      })

      const defaultTools = result.current.getDefaultDisabledTools()
      expect(defaultTools).toEqual(['server-1::tool-1', 'server-1::tool-2'])
    })

    it('should return empty array when no defaults set', () => {
      const { result } = renderHook(() => useToolAvailable())

      const defaultTools = result.current.getDefaultDisabledTools()
      expect(defaultTools).toEqual([])
    })
  })

  describe('initializeThreadTools', () => {
    it('should initialize thread with default tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      const allTools: MCPTool[] = [
        {
          name: 'tool-1',
          description: 'Tool 1',
          inputSchema: {},
          server: 'server-1',
        },
        {
          name: 'tool-2',
          description: 'Tool 2',
          inputSchema: {},
          server: 'server-1',
        },
        {
          name: 'tool-3',
          description: 'Tool 3',
          inputSchema: {},
          server: 'server-1',
        },
      ]

      act(() => {
        result.current.setDefaultDisabledTools([
          'server-1::tool-1',
          'server-1::tool-3',
        ])
        result.current.initializeThreadTools('new-thread', allTools)
      })

      expect(result.current.disabledTools['new-thread']).toEqual([
        'server-1::tool-1',
        'server-1::tool-3',
      ])
    })

    it('should not override existing thread settings', () => {
      const { result } = renderHook(() => useToolAvailable())

      const allTools: MCPTool[] = [
        {
          name: 'tool-1',
          description: 'Tool 1',
          inputSchema: {},
          server: 'server-1',
        },
        {
          name: 'tool-2',
          description: 'Tool 2',
          inputSchema: {},
          server: 'server-1',
        },
      ]

      act(() => {
        result.current.setDefaultDisabledTools(['server-1::tool-1'])
        result.current.setToolDisabledForThread(
          'existing-thread',
          'server-1',
          'tool-2',
          false
        )
        result.current.initializeThreadTools('existing-thread', allTools)
      })

      expect(result.current.disabledTools['existing-thread']).toEqual([
        'server-1::tool-1',
        'server-1::tool-2',
      ])
    })

    it('should filter default tools to only include existing tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      const allTools: MCPTool[] = [
        {
          name: 'tool-1',
          description: 'Tool 1',
          inputSchema: {},
          server: 'server-1',
        },
        {
          name: 'tool-2',
          description: 'Tool 2',
          inputSchema: {},
          server: 'server-1',
        },
      ]

      act(() => {
        result.current.setDefaultDisabledTools([
          'server-1::tool-1',
          'server-1::tool-nonexistent',
          'server-1::tool-2',
        ])
        result.current.initializeThreadTools('new-thread', allTools)
      })

      expect(result.current.disabledTools['new-thread']).toEqual([
        'server-1::tool-1',
        'server-1::tool-2',
      ])
    })

    it('should handle empty default tools', () => {
      const { result } = renderHook(() => useToolAvailable())

      const allTools: MCPTool[] = [
        {
          name: 'tool-1',
          description: 'Tool 1',
          inputSchema: {},
          server: 'server-1',
        },
      ]

      act(() => {
        result.current.setDefaultDisabledTools([])
        result.current.initializeThreadTools('new-thread', allTools)
      })

      expect(result.current.disabledTools['new-thread']).toEqual([])
    })

    it('should handle empty tools array', () => {
      const { result } = renderHook(() => useToolAvailable())

      act(() => {
        result.current.setDefaultDisabledTools(['server-1::tool-1'])
        result.current.initializeThreadTools('new-thread', [])
      })

      expect(result.current.disabledTools['new-thread']).toEqual([])
    })
  })

  describe('state management', () => {
    it('should maintain state across multiple hook instances', () => {
      const { result: result1 } = renderHook(() => useToolAvailable())
      const { result: result2 } = renderHook(() => useToolAvailable())

      act(() => {
        result1.current.setDefaultDisabledTools(['server-1::tool-default'])
        result1.current.setToolDisabledForThread(
          'thread-1',
          'server-1',
          'tool-specific',
          false
        )
      })

      expect(result2.current.defaultDisabledTools).toEqual([
        'server-1::tool-default',
      ])
      expect(result2.current.disabledTools['thread-1']).toEqual([
        'server-1::tool-default',
        'server-1::tool-specific',
      ])
    })
  })

  describe('complex scenarios', () => {
    it('should handle complete tool management workflow', () => {
      const { result } = renderHook(() => useToolAvailable())

      const allTools: MCPTool[] = [
        {
          name: 'tool-a',
          description: 'Tool A',
          inputSchema: {},
          server: 'test-server',
        },
        {
          name: 'tool-b',
          description: 'Tool B',
          inputSchema: {},
          server: 'test-server',
        },
        {
          name: 'tool-c',
          description: 'Tool C',
          inputSchema: {},
          server: 'test-server',
        },
      ]

      // Set default disabled tools (using composite keys)
      act(() => {
        result.current.setDefaultDisabledTools([
          'test-server::tool-a',
          'test-server::tool-b',
        ])
      })

      // Initialize thread with defaults
      act(() => {
        result.current.initializeThreadTools('thread-1', allTools)
      })

      expect(result.current.disabledTools['thread-1']).toEqual([
        'test-server::tool-a',
        'test-server::tool-b',
      ])

      // Enable tool-a for thread-1
      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'test-server',
          'tool-a',
          true
        )
      })

      expect(result.current.disabledTools['thread-1']).toEqual([
        'test-server::tool-b',
      ])

      // Disable tool-c for thread-1
      act(() => {
        result.current.setToolDisabledForThread(
          'thread-1',
          'test-server',
          'tool-c',
          false
        )
      })

      expect(result.current.disabledTools['thread-1']).toEqual([
        'test-server::tool-b',
        'test-server::tool-c',
      ])

      // Verify tool states
      expect(
        result.current.isToolDisabled('thread-1', 'test-server', 'tool-a')
      ).toBe(false)
      expect(
        result.current.isToolDisabled('thread-1', 'test-server', 'tool-b')
      ).toBe(true)
      expect(
        result.current.isToolDisabled('thread-1', 'test-server', 'tool-c')
      ).toBe(true)
    })
  })
})

describe('per-chat muted connectors', () => {
  beforeEach(() => {
    useToolAvailable.setState({
      mutedServers: {},
      defaultMutedServers: [],
    })
  })

  it('mutes a server for one thread only and falls back to the default elsewhere', () => {
    const store = useToolAvailable.getState()
    store.setServerMutedForThread('thread-1', 'linear', true)

    expect(
      useToolAvailable.getState().getMutedServersForThread('thread-1')
    ).toEqual(['linear'])
    expect(
      useToolAvailable.getState().isServerMutedForThread('thread-1', 'linear')
    ).toBe(true)
    expect(
      useToolAvailable.getState().getMutedServersForThread('thread-2')
    ).toEqual([])

    useToolAvailable
      .getState()
      .setServerMutedForThread('thread-1', 'linear', false)
    expect(
      useToolAvailable.getState().getMutedServersForThread('thread-1')
    ).toEqual([])
  })

  it('seeds a thread from the defaults the first time it is touched', () => {
    useToolAvailable.getState().setDefaultServerMuted('linear', true)
    expect(
      useToolAvailable.getState().getMutedServersForThread('new-thread')
    ).toEqual(['linear'])

    useToolAvailable
      .getState()
      .setServerMutedForThread('new-thread', 'exa', true)
    expect(
      useToolAvailable.getState().getMutedServersForThread('new-thread')
    ).toEqual(['linear', 'exa'])
    // The default itself is untouched by a per-thread change.
    expect(useToolAvailable.getState().getDefaultMutedServers()).toEqual([
      'linear',
    ])
  })

  it('does not duplicate a server muted twice', () => {
    useToolAvailable.getState().setServerMutedForThread('t', 'linear', true)
    useToolAvailable.getState().setServerMutedForThread('t', 'linear', true)
    expect(useToolAvailable.getState().getMutedServersForThread('t')).toEqual([
      'linear',
    ])
  })
})

it('moves skill and connector decisions from the task draft only to its new thread', () => {
  const tools = useToolAvailable.getState()
  tools.setSkillMuted('draft', 'pdf', true)
  tools.setServerMutedForThread('draft', 'notes', true)
  tools.setToolsDisabledForThread('draft', ['email::send'], true)
  tools.moveTaskTools('draft', 'thread')
  const after = useToolAvailable.getState()
  expect(after.mutedSkills.thread).toEqual(['pdf'])
  expect(after.mutedSkills.draft).toBeUndefined()
  expect(after.isServerMutedForThread('thread', 'notes')).toBe(true)
  expect(after.isToolDisabled('thread', 'email', 'send')).toBe(true)
  expect(after.defaultMutedServers).not.toContain('notes')
})
