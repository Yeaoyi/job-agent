import type { Workspace, WorkspaceAPI } from '../../shared/data'
import { emptyResume } from '../../shared/resume'

const previewKey = 'job-agent.preview-workspace.v1'
let preview: Workspace | null = null

function store(next: Workspace): Workspace {
  preview = next
  localStorage.setItem(previewKey, JSON.stringify(next))
  return next
}

const browserPreview: WorkspaceAPI = {
  async load(legacy) {
    if (preview) return preview
    const saved = localStorage.getItem(previewKey)
    if (saved) {
      const loaded = JSON.parse(saved) as Workspace
      return store({
        ...loaded,
        resume: { ...emptyResume, ...loaded.resume },
        resumeDocuments: loaded.resumeDocuments ?? [],
        jobAnalyses: loaded.jobAnalyses ?? [],
        interviewSessions: loaded.interviewSessions ?? []
      })
    }
    return store({
      version: 1,
      companies: legacy.companies ?? [],
      resume: { ...emptyResume, ...legacy.resume },
      resumeDocuments: [],
      resumeVersions: [],
      applicationIntents: [],
      jobAnalyses: [],
      interviewSessions: []
    })
  },
  async saveCompanies(companies) {
    if (!preview) throw new Error('数据尚未加载。')
    return store({ ...preview, companies })
  },
  async saveResume(resume) {
    if (!preview) throw new Error('数据尚未加载。')
    return store({
      ...preview,
      resume,
      resumeVersions: [
        { id: crypto.randomUUID(), createdAt: new Date().toISOString(), data: resume },
        ...preview.resumeVersions
      ]
    })
  },
  async addIntent(companyId, jobId) {
    if (!preview) throw new Error('数据尚未加载。')
    const company = preview.companies.find((item) => item.id === companyId)
    const job = company?.jobs.find((item) => item.id === jobId)
    if (!company || !job) throw new Error('岗位已不存在。')
    if (
      preview.applicationIntents.some(
        (item) => item.companyId === companyId && item.jobId === jobId
      )
    )
      throw new Error('这个岗位的投递意向已经记录。')
    const createdAt = new Date().toISOString()
    return store({
      ...preview,
      applicationIntents: [
        {
          id: crypto.randomUUID(),
          companyId,
          jobId,
          companyName: company.name,
          jobTitle: job.title,
          createdAt,
          updatedAt: createdAt,
          status: 'intent'
        },
        ...preview.applicationIntents
      ]
    })
  },
  async startBossApplication() {
    throw new Error('请在 Electron 桌面应用内打开 BOSS 直聘岗位。')
  },
  async updateApplication(id, update) {
    if (!preview) throw new Error('数据尚未加载。')
    const now = new Date().toISOString()
    return store({
      ...preview,
      applicationIntents: preview.applicationIntents.map((item) =>
        item.id === id ? { ...item, ...update, updatedAt: now } : item
      )
    })
  },
  async controlBossApplication() {
    return false
  },
  onBossApplicationStatus() {
    return () => undefined
  },
  async searchJobsOnline() {
    throw new Error('在线岗位搜索仅在秋招投递助手桌面应用中可用。')
  },
  async backup() {
    throw new Error('请在 Electron 桌面应用内导出备份。')
  },
  async importResume() {
    throw new Error('请在 Electron 桌面应用内选择并解析简历文件。')
  },
  async saveResumeReview() {
    throw new Error('请在 Electron 桌面应用内保存校对。')
  },
  async confirmResumeReview() {
    throw new Error('请在 Electron 桌面应用内确认校对。')
  },
  async openResumeOriginal() {
    throw new Error('请在 Electron 桌面应用内打开原文件。')
  },
  async deleteResumeDocument() {
    throw new Error('请在 Electron 桌面应用内管理简历文件。')
  },
  async getAISettings() {
    return { baseUrl: 'https://api.openai.com/v1', model: 'gpt-5-mini', hasApiKey: false }
  },
  async getDataDirectory() {
    return '浏览器预览模式没有独立的桌面数据目录。'
  },
  async openDataDirectory() {
    throw new Error('请在 Electron 桌面应用内打开数据目录。')
  },
  async chooseDataDirectory() {
    throw new Error('请在 Electron 桌面应用内选择数据目录。')
  },
  async switchDataDirectory() {
    throw new Error('请在 Electron 桌面应用内切换数据目录。')
  },
  async saveAISettings(settings) {
    return { baseUrl: settings.baseUrl, model: settings.model, hasApiKey: Boolean(settings.apiKey) }
  },
  async testAIConnection() {
    throw new Error('请在 Electron 桌面应用内测试模型连接。')
  },
  async analyzeJob() {
    throw new Error('请在 Electron 桌面应用内运行 AI 分析。')
  },
  async cancelJobAnalysis() {
    return false
  },
  async startInterview() {
    throw new Error('请在 Electron 桌面应用内运行模拟面试。')
  },
  async answerInterview() {
    throw new Error('请在 Electron 桌面应用内运行模拟面试。')
  },
  async finishInterview() {
    throw new Error('请在 Electron 桌面应用内运行模拟面试。')
  },
  async cancelInterview() {
    return false
  },
  async restore() {
    throw new Error('请在 Electron 桌面应用内恢复备份。')
  },
  async clearAllData() {
    return store({
      version: 1,
      clearedAt: new Date().toISOString(),
      companies: [],
      resume: { ...emptyResume },
      resumeDocuments: [],
      resumeVersions: [],
      applicationIntents: [],
      jobAnalyses: [],
      interviewSessions: []
    })
  }
}

export const dataAPI: WorkspaceAPI = window.api ?? browserPreview
