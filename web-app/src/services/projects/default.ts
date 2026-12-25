/**
 * Default Projects Service - localStorage implementation
 */

import { ulid } from 'ulidx'
import type { ProjectsService, ThreadFolder } from './types'
import { localStorageKey } from '@/constants/localStorage'

export class DefaultProjectsService implements ProjectsService {
  private storageKey = localStorageKey.threadManagement

  private loadFromStorage(strict = false): ThreadFolder[] {
    try {
      const stored = localStorage.getItem(this.storageKey)
      if (!stored) return []
      const data = JSON.parse(stored)
      if (!Array.isArray(data.state?.folders)) {
        throw new Error('Invalid project list')
      }
      return data.state.folders
    } catch (error) {
      if (strict) throw error
      console.error('Error loading projects from localStorage:', error)
      return []
    }
  }

  private saveToStorage(projects: ThreadFolder[], strict = false): void {
    try {
      const data = {
        state: { folders: projects },
        version: 0,
      }
      localStorage.setItem(this.storageKey, JSON.stringify(data))
    } catch (error) {
      if (strict) throw error
      console.error('Error saving projects to localStorage:', error)
    }
  }

  async getProjects(): Promise<ThreadFolder[]> {
    return this.loadFromStorage()
  }

  // Persist the destinations before any thread references them. A failed
  // storage read or write stops the import so all chats stay visible.
  async ensureImportedProjects(
    workspaces: { key: string; name: string }[]
  ): Promise<ThreadFolder[]> {
    const folders = this.loadFromStorage(true)
    const keys = new Set(folders.map((folder) => folder.importedWorkspace))
    const names = new Set(folders.map((folder) => folder.name.toLowerCase()))
    const originalCount = folders.length
    for (const { key, name } of workspaces) {
      if (keys.has(key)) continue
      let label = name
      let suffix = 2
      while (names.has(label.toLowerCase())) label = `${name} (${suffix++})`
      folders.push({
        id: ulid(),
        name: label,
        updated_at: Date.now(),
        importedWorkspace: key,
      })
      keys.add(key)
      names.add(label.toLowerCase())
    }
    if (folders.length !== originalCount) this.saveToStorage(folders, true)
    return folders
  }

  async addProject(name: string, assistantId?: string): Promise<ThreadFolder> {
    const newProject: ThreadFolder = {
      id: ulid(),
      name,
      updated_at: Date.now(),
      assistantId,
    }

    const projects = this.loadFromStorage()
    const updatedProjects = [...projects, newProject]
    this.saveToStorage(updatedProjects)

    return newProject
  }

  async updateProject(id: string, name: string, assistantId?: string): Promise<void> {
    const projects = this.loadFromStorage()
    const updatedProjects = projects.map((project) =>
      project.id === id
        ? { ...project, name, updated_at: Date.now(), assistantId }
        : project
    )
    this.saveToStorage(updatedProjects)
  }

  async deleteProject(id: string): Promise<void> {
    const projects = this.loadFromStorage()
    const updatedProjects = projects.filter((project) => project.id !== id)
    this.saveToStorage(updatedProjects)
  }

  async getProjectById(id: string): Promise<ThreadFolder | undefined> {
    const projects = this.loadFromStorage()
    return projects.find((project) => project.id === id)
  }

  async setProjects(projects: ThreadFolder[]): Promise<void> {
    this.saveToStorage(projects)
  }
}
