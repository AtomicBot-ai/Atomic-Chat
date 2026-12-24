import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { Routes, routeToCommand } from '@/lib/service'

const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../..'
)
const TAURI_ROOT = join(REPO_ROOT, 'src-tauri')
const PLUGINS_ROOT = join(TAURI_ROOT, 'plugins')

const EXPECTED_DESKTOP_ONLY = new Set([
  'set_quit_confirmation',
  'answer_quit_confirmation',
  'preview_package',
  // Local Codex and Claude Code transcripts live on desktop.
  'list_agent_chats',
  'import_agent_chats',
  // Agent threads own a desktop-only standalone pi process.
  'pi_agent_attach',
  'pi_agent_call',
  'pi_agent_clone_snapshot',
  'pi_agent_clone_task',
  'pi_agent_start',
  'pi_agent_status',
  'scheduled_preview',
  'scheduled_tasks',
  'scheduled_report',
  'pi_agent_stop',
  'pi_agent_ui_respond',
  'pi_packages_import_folder',
  'pi_packages_install',
  'pi_packages_list',
  'pi_packages_remove',
  // Free space and file system of a download destination for the queue's
  // admission check. Mobile keeps `get_download_free_space`, which the web
  // preflight falls back to when this command is missing.
  'get_disk_space_info',
  // Atomic Chat account sign-in. Desktop only for now: Google needs a loopback
  // listener and the system browser, and `PlatformFeature.ACCOUNTS` gates the
  // UI to match (docs/decisions/2026-11-10-sign-in-to-an-atomic-chat-account.md).
  'account_cancel_login',
  'account_delete',
  'account_email_start',
  'account_email_verify',
  'account_google_login',
  'account_logout',
  'account_profile',
  'account_providers',
  'account_remote_close_pairing_code',
  'account_remote_connections',
  'account_remote_decide',
  'account_remote_disconnect',
  'account_remote_hosts',
  'account_remote_pair',
  'account_remote_pairing_code',
  'account_remote_remove_host',
  'account_remote_request',
  'account_remote_revoke',
  'account_remote_set_sharing',
  'account_remote_status',
  'account_revoke_session',
  'account_sessions',
  'account_status',
  'account_update_profile',
  // atomic-chat-core is a native sidecar. Mobile builds neither bundle it nor
  // expose its process lifecycle and control commands.
  'atomic_core_call',
  'atomic_core_snapshot',
  'atomic_core_status',
  // The privileged step of a TensorRT-LLM setup: `pkexec` on a copy of that core
  // on Linux, UAC on Windows.
  'atomic_core_run_host_step',
  // Restarting Windows or ending the Linux session after a host step that needs it.
  'atomic_core_finish_session_step',
  // FastFlowLM, the core's AMD NPU runtime: the desktop app owns its model
  // transfers and publication (the core only checks and guards models), and
  // runs its privileged host step (installing the AMD NPU driver, or the Linux
  // memlock limit). Mobile ships neither the core nor an NPU runtime.
  'atomic_fastflowlm_install_jobs',
  'atomic_fastflowlm_install_model',
  'atomic_fastflowlm_recover_mutations',
  'atomic_fastflowlm_remove_model',
  'atomic_fastflowlm_run_host_step',
  // Splash manages pinned checkpoints and installation jobs on the desktop.
  'atomic_splash_acquire',
  'atomic_splash_cancel',
  'atomic_splash_cleanup_drafts',
  'atomic_splash_job_plan',
  'atomic_splash_jobs',
  'atomic_splash_list_local_checkpoint',
  'atomic_splash_pause',
  'atomic_splash_preview_source_removal',
  'atomic_splash_probe_local_checkpoint_file',
  'atomic_splash_probe_local_weights',
  'atomic_splash_probe_snapshot_file',
  'atomic_splash_remove_source',
  // Strata, the core's model runtime: the desktop app acquires its immutable
  // sources, tracks the transfers and publishes or removes the result for the
  // core. Mobile ships neither the core nor Strata.
  'atomic_strata_acquire',
  'atomic_strata_finish_install',
  'atomic_strata_jobs',
  'atomic_strata_remove_model',
  // ChatGPT subscription sign-in. Desktop only on purpose: the OAuth callback
  // needs a loopback listener on a fixed port, and the refresh token needs a
  // mode-0600 file. `PlatformFeature.CHATGPT_SUBSCRIPTION` gates the UI to
  // match.
  'chatgpt_cancel_login',
  'chatgpt_login',
  'chatgpt_logout',
  'chatgpt_models',
  'chatgpt_status',
  'check_for_app_updates',
  // Writes the logs through the crash-report scrubber, which lives in the
  // desktop-only telemetry module; the mobile targets have no Logs window.
  'export_logs',
  // An AI Hub bundle's zip, unpacked by the GenieX installer (change add-geniex-runtime): a
  // desktop model store, and GenieX runs on Snapdragon X laptops only.
  'extract_zip',
  // The session resolver answers from the app's mirror of atomic-chat-core's session table, and
  // no core runs on the mobile targets.
  'list_local_sessions',
  'model_process_memory',
  'resolve_local_session',
  'is_update_available',
  // `lib/package-managed.ts` reads a rejection as "not package-managed" for
  // that call, and the mobile targets have no updater to turn off.
  'is_package_managed_install',
  // Best-effort crash-reporting scope sync. Every call site in
  // `lib/sentry.ts` swallows a rejection, and `PlatformFeature.ANALYTICS` is
  // false on mobile, so their absence there changes nothing.
  'set_telemetry_consent',
  'set_telemetry_context',
  'set_telemetry_user',
])
const EXPECTED_MOBILE_ONLY = new Set<string>()

/**
 * Commands that shared (non-platform-gated) frontend code invokes, and that
 * must therefore exist on BOTH handlers.
 *
 * ATO — #293: `providers/tauri.ts` routes every provider's model listing
 * through `get_local_http` with no platform branch, but the command was
 * registered only on desktop — so a custom OpenAI-compatible provider listed
 * nothing at all on iOS. The "registers every frontend app command" check
 * below compares against the *union* of both handlers, which is exactly why
 * it shipped; this set closes that hole.
 */
const MOBILE_REQUIRED = [
  'cancel_local_stream',
  'get_local_http',
  'post_local_http',
  'stream_local_http',
  'test_proxy_connection',
]
const EXPECTED_PLUGIN_IDS = [
  'atomic-audio',
  'hardware',
  'llamacpp',
  'llamacpp-upstream',
  'rag',
  'vector-db',
]

// Core still exposes these legacy Jan routes to browser/default services. They
// are implemented with web APIs or service adapters rather than Rust commands.
const KNOWN_NON_TAURI_ROUTES = new Set([
  'ack_deep_link',
  'app_update_download',
  'append_file_sync',
  'base_extensions',
  'base_name',
  'copy_file',
  'dir_name',
  'get_gguf_files',
  'get_resource_path',
  'hide_main_window',
  'hide_quick_ask_window',
  'install_extension',
  'invoke_extension_func',
  'is_subdirectory',
  'log',
  'open_external_url',
  'quick_ask_size_updated',
  'select_directory',
  'select_files',
  'send_quick_ask_input',
  'set_close_app',
  'set_maximize_app',
  'set_minimize_app',
  'set_native_theme_dark',
  'set_native_theme_light',
  'show_main_window',
  'show_open_menu',
  'show_toast',
  'unlink_sync',
  'uninstall_extension',
  'update_extension',
  'write_blob',
  'write_env_file_to_config',
])

// These calls predate the current Rust surface. Keeping the exceptions tied to
// exact names ensures that any newly introduced missing command still fails.
const KNOWN_UNREGISTERED_APP_COMMANDS = new Set([
  'install_extension',
  'security_clear_logs',
  'security_generate_token',
  'security_get_devices',
  'security_get_logs',
  'security_get_status',
  'security_revoke_device',
  'security_set_auth_mode',
  'security_set_password',
  'security_set_require_pairing',
  'uninstall_extension',
])

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

function setDifference(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  return new Set([...left].filter((value) => !right.has(value)))
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort()
}

function extractDelimited(
  source: string,
  marker: string,
  open = '[',
  close = ']'
): string {
  const markerIndex = source.indexOf(marker)
  if (markerIndex < 0) throw new Error(`Missing marker: ${marker}`)

  const start = source.indexOf(open, markerIndex + marker.length)
  if (start < 0) throw new Error(`Missing ${open} after marker: ${marker}`)

  let depth = 0
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === open) depth += 1
    if (source[index] === close) depth -= 1
    if (depth === 0) return source.slice(start + 1, index)
  }
  throw new Error(`Unclosed ${open} after marker: ${marker}`)
}

function commandNamesFromHandler(body: string): Set<string> {
  const withoutComments = body.replace(/\/\/.*$/gm, '')
  return new Set(
    withoutComments
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => entry.split('::').at(-1)!)
  )
}

function appHandlerSets(): {
  desktop: Set<string>
  mobile: Set<string>
} {
  const source = read(join(TAURI_ROOT, 'src/lib.rs'))
  const marker = '.invoke_handler(tauri::generate_handler!'
  const firstStart = source.indexOf(marker)
  const desktopBody = extractDelimited(source.slice(firstStart), marker)
  const secondStart = source.indexOf(marker, firstStart + marker.length)
  const mobileBody = extractDelimited(source.slice(secondStart), marker)
  return {
    desktop: commandNamesFromHandler(desktopBody),
    mobile: commandNamesFromHandler(mobileBody),
  }
}

type PluginContract = {
  buildCommands: Set<string>
  defaultPermissions: Set<string>
  generatedPermissions: Set<string>
  handlers: Set<string>
  id: string
}

function pluginContracts(): PluginContract[] {
  return readdirSync(PLUGINS_ROOT, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && entry.name.startsWith('tauri-plugin-')
    )
    .flatMap((entry) => {
      const root = join(PLUGINS_ROOT, entry.name)
      const libPath = join(root, 'src/lib.rs')
      const buildPath = join(root, 'build.rs')
      try {
        const libSource = read(libPath)
        const id = libSource.match(/Builder::new\("([^"]+)"\)/)?.[1]
        if (!id) return []

        const handlerBody = extractDelimited(
          libSource,
          '.invoke_handler(tauri::generate_handler!'
        )
        const buildSource = read(buildPath)
        const buildBody =
          buildSource.match(/const COMMANDS[^=]*=\s*&\[(.*?)\];/s)?.[1] ??
          buildSource.match(
            /tauri_plugin::Builder::new\(\s*&\[(.*?)\]\s*\)/s
          )?.[1]
        if (!buildBody) throw new Error(`Missing COMMANDS in ${buildPath}`)
        const defaultSource = read(join(root, 'permissions/default.toml'))
        const generatedRoot = join(root, 'permissions/autogenerated/commands')

        return [
          {
            id,
            handlers: commandNamesFromHandler(handlerBody),
            buildCommands: new Set(
              [...buildBody.matchAll(/"([a-z0-9_]+)"/g)].map(
                (match) => match[1]
              )
            ),
            defaultPermissions: new Set(
              [...defaultSource.matchAll(/"allow-([a-z0-9-]+)"/g)].map(
                (match) => match[1].replaceAll('-', '_')
              )
            ),
            generatedPermissions: new Set(
              readdirSync(generatedRoot)
                .filter((file) => extname(file) === '.toml')
                .map((file) => basename(file, '.toml'))
            ),
          },
        ]
      } catch {
        return []
      }
    })
}

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name)
    if (
      entry.isDirectory() &&
      !['dist', 'node_modules', 'test', '__tests__'].includes(entry.name)
    ) {
      return sourceFiles(path)
    }
    if (
      entry.isFile() &&
      ['.ts', '.tsx'].includes(extname(entry.name)) &&
      !entry.name.includes('.test.')
    ) {
      return [path]
    }
    return []
  })
}

function frontendInvokeCommands(): Map<string, Set<string>> {
  const roots = [
    join(REPO_ROOT, 'web-app/src'),
    join(REPO_ROOT, 'extensions'),
    ...readdirSync(PLUGINS_ROOT)
      .filter((name) => name.startsWith('tauri-plugin-'))
      .map((name) => join(PLUGINS_ROOT, name, 'guest-js')),
  ]
  const commands = new Map<string, Set<string>>()

  for (const root of roots) {
    let files: string[]
    try {
      files = sourceFiles(root)
    } catch {
      continue
    }
    for (const file of files) {
      const source = read(file)
      const pattern = /\binvoke(?:<[^;()]*>)?\s*\(\s*(['"`])([^'"`${}]+)\1/g
      for (const match of source.matchAll(pattern)) {
        const command = match[2]
        const origins = commands.get(command) ?? new Set<string>()
        origins.add(file.slice(REPO_ROOT.length + 1))
        commands.set(command, origins)
      }
    }
  }
  return commands
}

function configuredDesktopPluginDefaults(): Set<string> {
  const config = JSON.parse(read(join(TAURI_ROOT, 'tauri.conf.json'))) as {
    app: { security: { capabilities: string[] } }
  }
  const granted = new Set<string>()
  for (const capability of config.app.security.capabilities) {
    const path = join(TAURI_ROOT, 'capabilities', `${capability}.json`)
    const parsed = JSON.parse(read(path)) as {
      permissions: Array<string | { identifier: string }>
    }
    for (const permission of parsed.permissions) {
      const identifier =
        typeof permission === 'string' ? permission : permission.identifier
      const match = identifier.match(/^([a-z0-9-]+):default$/)
      if (match) granted.add(match[1])
    }
  }
  return granted
}

describe('Tauri IPC contract', () => {
  const appHandlers = appHandlerSets()
  const allAppHandlers = new Set([
    ...appHandlers.desktop,
    ...appHandlers.mobile,
  ])
  const plugins = pluginContracts()
  const pluginById = new Map(plugins.map((plugin) => [plugin.id, plugin]))
  const frontendInvokes = frontendInvokeCommands()

  it('keeps the documented desktop/mobile handler split', () => {
    expect(
      sorted(setDifference(appHandlers.desktop, appHandlers.mobile))
    ).toEqual(sorted(EXPECTED_DESKTOP_ONLY))
    expect(
      sorted(setDifference(appHandlers.mobile, appHandlers.desktop))
    ).toEqual(sorted(EXPECTED_MOBILE_ONLY))
  })

  it('registers the commands shared frontend code needs on mobile too', () => {
    const missing = MOBILE_REQUIRED.filter(
      (command) => !appHandlers.mobile.has(command)
    )
    expect(sorted(missing)).toEqual([])
    // And they are not accidentally mobile-only either.
    const missingOnDesktop = MOBILE_REQUIRED.filter(
      (command) => !appHandlers.desktop.has(command)
    )
    expect(sorted(missingOnDesktop)).toEqual([])
  })

  it('registers every frontend app command', () => {
    const routeCommands = Routes.map(({ route }) => routeToCommand(route))
    const directCommands = [...frontendInvokes.keys()].filter(
      (command) => !command.startsWith('plugin:')
    )
    const missingRoutes = routeCommands.filter(
      (command) =>
        !allAppHandlers.has(command) && !KNOWN_NON_TAURI_ROUTES.has(command)
    )
    const missingDirect = directCommands.filter(
      (command) =>
        !allAppHandlers.has(command) &&
        !KNOWN_UNREGISTERED_APP_COMMANDS.has(command)
    )
    expect({
      direct: sorted(new Set(missingDirect)),
      routes: sorted(new Set(missingRoutes)),
    }).toEqual({ direct: [], routes: [] })
  })

  it('keeps plugin handlers, codegen, and permissions aligned', () => {
    const errors: string[] = []
    expect(sorted(pluginById.keys())).toEqual(EXPECTED_PLUGIN_IDS)
    for (const plugin of plugins) {
      for (const command of plugin.handlers) {
        if (!plugin.buildCommands.has(command)) {
          errors.push(`${plugin.id}: build.rs missing ${command}`)
        }
        if (!plugin.generatedPermissions.has(command)) {
          errors.push(`${plugin.id}: generated permission missing ${command}`)
        }
        if (!plugin.defaultPermissions.has(command)) {
          errors.push(`${plugin.id}: default permission missing ${command}`)
        }
      }
    }
    expect(errors.sort()).toEqual([])
  })

  it('authorizes every frontend plugin command', () => {
    const grantedPlugins = configuredDesktopPluginDefaults()
    const errors: string[] = []
    for (const command of frontendInvokes.keys()) {
      const match = command.match(/^plugin:([a-z0-9-]+)\|([a-z0-9_]+)$/)
      if (!match) continue
      const [, pluginId, commandName] = match
      const plugin = pluginById.get(pluginId)
      if (!plugin) {
        errors.push(`${command}: plugin is not registered`)
        continue
      }
      if (!plugin.handlers.has(commandName)) {
        errors.push(`${command}: handler is not registered`)
      }
      if (!plugin.defaultPermissions.has(commandName)) {
        errors.push(`${command}: default permission is missing`)
      }
      if (!grantedPlugins.has(pluginId)) {
        errors.push(`${command}: plugin default is absent from capabilities`)
      }
    }
    expect(errors.sort()).toEqual([])
  })
})
