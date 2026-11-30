import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AgentApprovalInline from '@/containers/AgentApprovalInline'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const approvalEvent = {
  type: 'approval_requested' as const,
  run_id: 'run-1',
  approval_id: 'approval-1',
  tool: 'mcp.github.create_issue',
  reason: 'tool is approval-gated',
  preview: { args: '{"title":"bug"}' },
  affected_resources: [
    { kind: 'mcp', value: 'mcp.github.create_issue', operation: 'call' },
  ],
  can_remember: true,
}

describe('AgentApprovalInline', () => {
  it.each([
    ['agentApproval.approveOnce', 'allow_once'],
    ['agentApproval.alwaysAllow', 'always_allow'],
    ['agentApproval.deny', 'deny'],
  ])('sends the selected decision from %s', (label, decision) => {
    const resolveApproval = vi.fn()
    render(
      <AgentApprovalInline
        approval={approvalEvent}
        approvalResolving={false}
        resolveApproval={resolveApproval}
      />
    )
    fireEvent.click(screen.getByText(label))
    expect(resolveApproval).toHaveBeenCalledWith(decision)
  })

  it('keeps the raw tool and its arguments behind the details disclosure', () => {
    render(
      <AgentApprovalInline
        approval={approvalEvent}
        approvalResolving={false}
        resolveApproval={vi.fn()}
      />
    )
    expect(screen.getByTestId('agent-approval-inline')).toHaveTextContent(
      'agentApproval.summary.connectedTool'
    )
    expect(screen.queryByText(approvalEvent.tool)).toBeNull()
    fireEvent.click(screen.getByText('agentApproval.showDetails'))
    expect(screen.getByText(approvalEvent.tool)).toBeVisible()
    expect(screen.getByText(/bug/)).toBeVisible()
  })

  it('hides Always allow when the request cannot be remembered', () => {
    render(
      <AgentApprovalInline
        approval={{ ...approvalEvent, can_remember: false }}
        approvalResolving={false}
        resolveApproval={vi.fn()}
      />
    )
    expect(screen.queryByText('agentApproval.alwaysAllow')).toBeNull()
  })
})
