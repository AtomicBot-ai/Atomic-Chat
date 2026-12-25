export const route = {
  // home as new chat or thread
  home: '/',
  // the first-run flow, full window
  onboarding: '/onboarding',
  appLogs: '/logs',
  project: '/project',
  projectDetail: '/project/$projectId',
  account: {
    index: '/settings/account',
    remote: '/settings/account/remote',
  },
  settings: {
    index: '/settings',
    model_providers: '/settings/providers',
    providers: '/settings/providers/$providerName',
    general: '/settings/general',
    storage: '/settings/storage',
    about: '/settings/about',
    connections: '/settings/connections',
    attachments: '/settings/attachments',
    chatHistory: '/settings/chat-history',
    voice: '/settings/voice',
    media: '/settings/media',
    interface: '/settings/interface',
    privacy: '/settings/privacy',
    shortcuts: '/settings/shortcuts',
    extensions: '/settings/extensions',
    local_api_server: '/settings/local-api-server',
    mcp_servers: '/settings/mcp-servers',
    https_proxy: '/settings/https-proxy',
    remote_lan: '/settings/remote-lan',
    hardware: '/settings/hardware',
    assistant: '/settings/assistant',
  },
  cloud: {
    index: '/cloud/',
  },
  endpoints: {
    index: '/endpoints/',
  },
  hub: {
    index: '/hub/',
    model: '/hub/$modelId',
  },
  downloads: '/downloads',
  images: {
    index: '/images/',
    workflow: '/images/$workflow',
  },
  audios: {
    index: '/audios/',
  },
  videos: {
    index: '/videos/',
  },
  launch: {
    index: '/launch/',
  },
  piPackages: '/settings/pi-packages',
  connectors: {
    index: '/connectors/',
  },
  api: {
    index: '/api/',
    activity: '/api/activity',
    connections: '/api/connections',
    model: '/api/model',
  },
  skills: {
    index: '/skills/',
  },
  localApiServerlogs: '/local-api-server/logs',
  systemMonitor: '/system-monitor',
  threadsDetail: '/threads/$threadId',
}
