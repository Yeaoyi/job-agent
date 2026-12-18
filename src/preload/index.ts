import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { WorkspaceAPI } from '../shared/data'

// Custom APIs for renderer
const api: WorkspaceAPI = {
  load: (legacy) => ipcRenderer.invoke('workspace:load', legacy),
  saveCompanies: (companies) => ipcRenderer.invoke('workspace:save-companies', companies),
  saveResume: (resume) => ipcRenderer.invoke('workspace:save-resume', resume),
  importResume: () => ipcRenderer.invoke('resume:import'),
  saveResumeReview: (id, fields, selected) =>
    ipcRenderer.invoke('resume:save-review', id, fields, selected),
  confirmResumeReview: (id, fields, selected, currentDraft) =>
    ipcRenderer.invoke('resume:confirm-review', id, fields, selected, currentDraft),
  openResumeOriginal: (id) => ipcRenderer.invoke('resume:open-original', id),
  deleteResumeDocument: (id) => ipcRenderer.invoke('resume:delete', id),
  addIntent: (companyId, jobId) => ipcRenderer.invoke('workspace:add-intent', companyId, jobId),
  startBossApplication: (companyId, jobId, greeting) =>
    ipcRenderer.invoke('application:start-boss', companyId, jobId, greeting),
  updateApplication: (id, update) => ipcRenderer.invoke('application:update', id, update),
  controlBossApplication: (id, action) =>
    ipcRenderer.invoke('application:boss-control', id, action),
  onBossApplicationStatus: (listener): (() => void) => {
    const handler = (_event: IpcRendererEvent, status: Parameters<typeof listener>[0]): void =>
      listener(status)
    ipcRenderer.on('application:boss-status', handler)
    return () => ipcRenderer.removeListener('application:boss-status', handler)
  },
  searchJobsOnline: (keyword, city) => ipcRenderer.invoke('jobs:search-online', keyword, city),
  getAISettings: () => ipcRenderer.invoke('ai:get-settings'),
  getDataDirectory: () => ipcRenderer.invoke('app:get-data-directory'),
  openDataDirectory: () => ipcRenderer.invoke('app:open-data-directory'),
  chooseDataDirectory: () => ipcRenderer.invoke('app:choose-data-directory'),
  switchDataDirectory: (directory) => ipcRenderer.invoke('app:switch-data-directory', directory),
  saveAISettings: (settings) => ipcRenderer.invoke('ai:save-settings', settings),
  testAIConnection: (settings) => ipcRenderer.invoke('ai:test-connection', settings),
  analyzeJob: (companyId, jobId, resume, sourceKey) =>
    ipcRenderer.invoke('ai:analyze-job', companyId, jobId, resume, sourceKey),
  cancelJobAnalysis: () => ipcRenderer.invoke('ai:cancel-analysis'),
  startInterview: (companyId, jobId, questionLimit) =>
    ipcRenderer.invoke('interview:start', companyId, jobId, questionLimit),
  answerInterview: (sessionId, question, answer) =>
    ipcRenderer.invoke('interview:answer', sessionId, question, answer),
  finishInterview: (sessionId) => ipcRenderer.invoke('interview:finish', sessionId),
  cancelInterview: () => ipcRenderer.invoke('interview:cancel'),
  backup: () => ipcRenderer.invoke('workspace:backup'),
  restore: () => ipcRenderer.invoke('workspace:restore'),
  clearAllData: () => ipcRenderer.invoke('workspace:clear-all')
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
