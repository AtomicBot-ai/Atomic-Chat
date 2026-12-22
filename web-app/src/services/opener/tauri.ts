/**
 * Tauri Opener Service - Desktop implementation
 */

import { invoke } from '@tauri-apps/api/core'
import { DefaultOpenerService } from './default'

export class TauriOpenerService extends DefaultOpenerService {
  // Not the plugin's `openUrl`: in the Linux AppImage it starts `xdg-open` with
  // the bundle's libraries, and no browser appears. See
  // src-tauri/src/core/host_opener.rs.
  async open(target: string): Promise<void> {
    try {
      await invoke('open_external_url', { url: target })
    } catch (error) {
      console.error('Error opening target in Tauri:', error)
      throw error
    }
  }

  async openPath(path: string): Promise<void> {
    try {
      await invoke('open_file_explorer', { path })
    } catch (error) {
      console.error('Error opening path in Tauri:', error)
      throw error
    }
  }

  // Not the plugin's `revealItemInDir`: on Linux its command blocks on D-Bus
  // inside the async runtime and aborts the app. See `reveal_in_file_manager`
  // in src-tauri/src/core/system/commands.rs.
  async revealItemInDir(path: string): Promise<void> {
    try {
      await invoke('reveal_in_file_manager', { path })
    } catch (error) {
      console.error('Error revealing item in directory in Tauri:', error)
      throw error
    }
  }
}
