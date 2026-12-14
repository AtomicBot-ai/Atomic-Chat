export const scheduleGuidance =
  'Use schedule_task for requests to schedule work in Atomic Chat. Propose the task immediately when its instructions and cadence are clear. Never inspect the workspace, write scripts, ask which operating system to use or configure cron for scheduling unless explicitly requested. For every N hours use hourly with interval N and omit time unless specified. Each run continues in the same task chat by default. Keep initial values and per-run changes distinct from the interval. Only the user can activate a proposal by confirming the card.'

/** Shared by the bundled Pi extension and the ordinary Chat transport. */
export const scheduleTool = {
  server: 'atomic',
  name: 'schedule_task',
  description:
    'Atomic Chat’s built-in scheduler. Use for explicit future or recurring agent work. List for a taskId before changing a schedule. ' +
    scheduleGuidance,
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['create', 'list', 'update', 'pause', 'resume'],
      },
      taskId: { type: 'string' },
      title: { type: 'string' },
      prompt: {
        type: 'string',
        description:
          'Self-contained instructions for a separate agent, without scheduling instructions.',
      },
      frequency: {
        type: 'string',
        enum: ['once', 'hourly', 'daily', 'weekly', 'monthly'],
      },
      interval: {
        type: 'integer',
        description: 'Every N periods, defaults to 1.',
      },
      date: {
        type: 'string',
        description: 'YYYY-MM-DD start date. Required for once.',
      },
      time: {
        type: 'string',
        description: 'HH:mm local 24-hour time. Optional for hourly intervals.',
      },
      zone: {
        type: 'string',
        description: 'IANA time zone, defaults to computer zone.',
      },
      weekdays: {
        type: 'array',
        items: { type: 'integer' },
        description: 'For weekly: Monday=1 through Sunday=7.',
      },
    },
    required: ['action'],
    additionalProperties: false,
  },
}
export const scheduleDialog = 'atomic-schedule-proposal-v1'
