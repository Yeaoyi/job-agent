import { BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { access, copyFile, mkdir, readFile, rename, rm, writeFile, stat } from 'node:fs/promises'
import { join, extname, basename, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  ApplicationStatus,
  ApplicationUpdate,
  BossAssistantEvent,
  Company,
  InterviewExchange,
  InterviewSession,
  LegacyData,
  ResumeData,
  ResumeDocument,
  Workspace
} from '../shared/data'
import { emptyResume, resumeKeys, mergeReviewedResume } from '../shared/resume'
import { analysisSourceKey } from '../shared/analysis-source'
import { isBossJobUrl } from '../shared/boss-application'
import { controlBossApplicationWindow, openBossApplicationWindow } from './boss-window'
import { searchJobsOnline } from './online-job-search'
import { analyzeJobWithAI, getAISettings, saveAISettings, testAIConnection } from './ai-service'
import {
  generateInterviewFinish,
  generateInterviewQuestion,
  generateInterviewSummary,
  generateInterviewTurn
} from './ai-service'
import { dataDirectory, isSameOrNestedPath, persistDataDirectory } from './storage'
import {
  MAX_DOCUMENTS,
  MAX_RESUME_BYTES,
  originalPath,
  parseInWorker,
  readOriginal,
  removeOriginal,
  storeOriginal
} from './resume-files'
const filePath = (): string => join(dataDirectory(), 'workspace-v1.json')
const managedDataNames = ['workspace-v1.json', 'resume-files', 'ai-settings-v1.json'] as const
const clearTransactionName = '.job-agent-clear-transaction'
type ClearJournal = {
  version: 1
  stage: 'prepared' | 'moved' | 'committed'
  originals: string[]
}
const string = (value: unknown): string => (typeof value === 'string' ? value : '')
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const applicationStatuses: ApplicationStatus[] = [
  'intent',
  'prepared',
  'opened',
  'filled',
  'sent',
  'communicating',
  'interview',
  'ended'
]

function normalizeCompanies(value: unknown): Company[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item) => string(record(item).name).trim())
    .map((item) => {
      const company = record(item)
      return {
        id: string(company.id) || randomUUID(),
        name: string(company.name).trim(),
        industry: string(company.industry),
        city: string(company.city),
        recruitmentUrl: string(company.recruitmentUrl),
        jobs: Array.isArray(company.jobs)
          ? company.jobs
              .filter((job) => string(record(job).title).trim())
              .map((job) => {
                const fields = record(job)
                return {
                  id: string(fields.id) || randomUUID(),
                  title: string(fields.title).trim(),
                  type: string(fields.type),
                  salary: string(fields.salary),
                  jd: string(fields.jd),
                  applyUrl: string(fields.applyUrl)
                }
              })
          : []
      }
    })
}

function normalizeResume(value: unknown): ResumeData {
  const data = record(value)
  return {
    name: string(data.name),
    phone: string(data.phone),
    targetRole: string(data.targetRole),
    city: string(data.city),
    email: string(data.email),
    summary: string(data.summary),
    experience: string(data.experience),
    skills: string(data.skills),
    education: string(data.education)
  }
}

function emptyWorkspace(clearedAt?: string): Workspace {
  return {
    version: 1,
    ...(clearedAt ? { clearedAt } : {}),
    companies: [],
    resume: { ...emptyResume },
    resumeVersions: [],
    applicationIntents: [],
    resumeDocuments: [],
    jobAnalyses: [],
    interviewSessions: []
  }
}

function normalizeWorkspace(value: unknown): Workspace {
  const data = record(value)
  if (data.version !== 1) throw new Error('备份文件版本不受支持。')
  if (
    !Array.isArray(data.companies) ||
    !Array.isArray(data.resumeVersions) ||
    !Array.isArray(data.applicationIntents) ||
    !data.resume
  ) {
    throw new Error('数据文件内容不完整。')
  }
  const requireFields = (value: unknown, fields: string[]): void => {
    const item = record(value)
    if (fields.some((field) => typeof item[field] !== 'string'))
      throw new Error('备份中存在无效字段。')
  }
  const ids = new Set<string>()
  const checkId = (id: unknown): void => {
    if (typeof id !== 'string' || !id || ids.has(id))
      throw new Error('备份包含缺失或重复的记录编号。')
    ids.add(id)
  }
  for (const company of data.companies) {
    requireFields(company, ['id', 'name', 'industry', 'city', 'recruitmentUrl'])
    const item = record(company)
    checkId(item.id)
    if (!string(item.name).trim() || !Array.isArray(item.jobs)) throw new Error('企业数据无效。')
    for (const job of item.jobs) {
      requireFields(job, ['id', 'title', 'type', 'salary', 'jd', 'applyUrl'])
      checkId(record(job).id)
      if (!string(record(job).title).trim()) throw new Error('岗位名称不能为空。')
    }
  }
  // New fields default to empty for pre-parser workspaces and backups.
  const resumeFields = resumeKeys.filter((key) => key !== 'phone' && key !== 'education')
  requireFields(data.resume, resumeFields)
  for (const version of data.resumeVersions) {
    requireFields(version, ['id', 'createdAt'])
    checkId(record(version).id)
    requireFields(record(version).data, resumeFields)
  }
  for (const intent of data.applicationIntents) {
    requireFields(intent, ['id', 'companyId', 'jobId', 'companyName', 'jobTitle', 'createdAt'])
    checkId(record(intent).id)
    if (!applicationStatuses.includes(string(record(intent).status) as ApplicationStatus))
      throw new Error('投递意向状态无效。')
  }
  const documents = data.resumeDocuments ?? []
  if (!Array.isArray(documents) || documents.length > MAX_DOCUMENTS)
    throw new Error('简历文件记录无效或数量过多。')
  for (const doc of documents) {
    const item = record(doc)
    requireFields(doc, ['id', 'fileName', 'format', 'importedAt', 'rawText', 'status'])
    checkId(item.id)
    if (
      !/^[0-9a-f-]{36}$/i.test(string(item.id)) ||
      !['pdf', 'docx'].includes(string(item.format)) ||
      !['pending', 'confirmed'].includes(string(item.status)) ||
      !Number.isInteger(item.size) ||
      (item.size as number) <= 0 ||
      (item.size as number) > MAX_RESUME_BYTES ||
      string(item.rawText).length > 200_000 ||
      !Array.isArray(item.warnings) ||
      item.warnings.some((entry) => typeof entry !== 'string') ||
      !Array.isArray(item.selectedFields) ||
      item.selectedFields.some((key) => !resumeKeys.includes(key as keyof ResumeData))
    )
      throw new Error('简历解析记录无效。')
    requireFields(item.fields, resumeKeys)
  }
  const analyses = data.jobAnalyses ?? []
  if (!Array.isArray(analyses) || analyses.length > 100)
    throw new Error('岗位分析记录无效或数量过多。')
  for (const analysis of analyses) {
    const item = record(analysis)
    requireFields(analysis, [
      'id',
      'companyId',
      'jobId',
      'createdAt',
      'model',
      'sourceKey',
      'summary'
    ])
    checkId(item.id)
    if (
      !Array.isArray(item.requirements) ||
      !Array.isArray(item.matched) ||
      !Array.isArray(item.gaps) ||
      !Array.isArray(item.suggestions)
    )
      throw new Error('岗位分析记录内容不完整。')
  }
  const interviews = data.interviewSessions ?? []
  if (!Array.isArray(interviews) || interviews.length > 100)
    throw new Error('模拟面试记录无效或数量过多。')
  for (const session of interviews) {
    const item = record(session)
    requireFields(session, [
      'id',
      'companyId',
      'jobId',
      'companyName',
      'jobTitle',
      'model',
      'createdAt',
      'status'
    ])
    checkId(item.id)
    if (!['active', 'completed', 'aborted'].includes(string(item.status)))
      throw new Error('面试会话状态无效。')
    if (
      !Number.isInteger(item.questionLimit) ||
      (item.questionLimit as number) < 1 ||
      (item.questionLimit as number) > 10
    )
      throw new Error('面试题数设置无效。')
    if (!Array.isArray(item.exchanges)) throw new Error('面试问答记录无效。')
    for (const exchange of item.exchanges) {
      const entry = record(exchange)
      requireFields(exchange, ['id', 'question', 'answer', 'feedback'])
      checkId(entry.id)
      if (
        string(entry.question).length > 2000 ||
        string(entry.answer).length > 8000 ||
        string(entry.feedback).length > 4000
      )
        throw new Error('面试问答内容无效。')
    }
  }
  return {
    version: 1,
    ...(string(data.clearedAt) ? { clearedAt: string(data.clearedAt) } : {}),
    companies: normalizeCompanies(data.companies),
    resume: normalizeResume(data.resume),
    resumeDocuments: documents.map((entry) => {
      const item = record(entry)
      return {
        id: string(item.id),
        fileName: basename(string(item.fileName)),
        format: item.format as 'pdf' | 'docx',
        size: item.size as number,
        importedAt: string(item.importedAt),
        rawText: string(item.rawText),
        warnings: item.warnings as string[],
        fields: normalizeResume(item.fields),
        selectedFields: [...new Set(item.selectedFields as (keyof ResumeData)[])],
        status: item.status as 'pending' | 'confirmed',
        ...(item.confirmedAt ? { confirmedAt: string(item.confirmedAt) } : {})
      }
    }),
    resumeVersions: data.resumeVersions
      .map((entry) => {
        const item = record(entry)
        return {
          id: string(item.id),
          createdAt: string(item.createdAt),
          data: normalizeResume(item.data)
        }
      })
      .filter((item) => item.id && item.createdAt),
    applicationIntents: data.applicationIntents
      .map((entry) => {
        const item = record(entry)
        return {
          id: string(item.id),
          companyId: string(item.companyId),
          jobId: string(item.jobId),
          companyName: string(item.companyName),
          jobTitle: string(item.jobTitle),
          createdAt: string(item.createdAt),
          updatedAt: string(item.updatedAt) || string(item.openedAt) || string(item.createdAt),
          status: applicationStatuses.includes(item.status as ApplicationStatus)
            ? (item.status as ApplicationStatus)
            : ('intent' as const),
          ...(item.platform === 'boss' ? { platform: 'boss' as const } : {}),
          ...(string(item.applyUrl) ? { applyUrl: string(item.applyUrl) } : {}),
          ...(string(item.greeting) ? { greeting: string(item.greeting).slice(0, 1000) } : {}),
          ...(string(item.openedAt) ? { openedAt: string(item.openedAt) } : {}),
          ...(string(item.filledAt) ? { filledAt: string(item.filledAt) } : {}),
          ...(string(item.resumeVersionId)
            ? { resumeVersionId: string(item.resumeVersionId) }
            : {}),
          ...(string(item.note) ? { note: string(item.note).slice(0, 2000) } : {}),
          ...(typeof item.assistantStatus === 'string' &&
          [
            'opening',
            'waiting-login',
            'waiting-verification',
            'finding-input',
            'filled',
            'manual-required',
            'closed',
            'stopped'
          ].includes(item.assistantStatus)
            ? { assistantStatus: item.assistantStatus as BossAssistantEvent['status'] }
            : {}),
          ...(string(item.assistantMessage)
            ? { assistantMessage: string(item.assistantMessage).slice(0, 240) }
            : {}),
          ...(string(item.assistantUpdatedAt)
            ? { assistantUpdatedAt: string(item.assistantUpdatedAt) }
            : {})
        }
      })
      .filter((item) => item.id && item.companyId && item.jobId),
    jobAnalyses: analyses.map((entry) => {
      const item = record(entry)
      const strings = (value: unknown, max: number): string[] =>
        Array.isArray(value) ? value.filter((part) => typeof part === 'string').slice(0, max) : []
      const pairs = (
        value: unknown,
        key: 'evidence' | 'reason'
      ): { requirement: string; evidence?: string; reason?: string }[] =>
        Array.isArray(value)
          ? value.slice(0, 12).map((part) => {
              const pair = record(part)
              return { requirement: string(pair.requirement), [key]: string(pair[key]) }
            })
          : []
      return {
        id: string(item.id),
        companyId: string(item.companyId),
        jobId: string(item.jobId),
        createdAt: string(item.createdAt),
        model: string(item.model),
        sourceKey: string(item.sourceKey),
        summary: string(item.summary),
        requirements: strings(item.requirements, 12),
        matched: pairs(item.matched, 'evidence') as { requirement: string; evidence: string }[],
        gaps: pairs(item.gaps, 'reason') as { requirement: string; reason: string }[],
        suggestions: strings(item.suggestions, 10)
      }
    }),
    interviewSessions: interviews.map((entry) => {
      const item = record(entry)
      return {
        id: string(item.id),
        companyId: string(item.companyId),
        jobId: string(item.jobId),
        companyName: string(item.companyName),
        jobTitle: string(item.jobTitle),
        model: string(item.model),
        createdAt: string(item.createdAt),
        updatedAt: string(item.updatedAt) || string(item.createdAt),
        status: item.status as 'active' | 'completed' | 'aborted',
        questionLimit: item.questionLimit as number,
        exchanges: (item.exchanges as unknown[]).map((exchange) => {
          const entry = record(exchange)
          return {
            id: string(entry.id),
            question: string(entry.question),
            answer: string(entry.answer),
            feedback: string(entry.feedback)
          }
        }),
        summary: string(item.summary).slice(0, 4000)
      }
    })
  }
}

let workspace: Workspace | null = null
let queue = Promise.resolve()
let importingResume = false
let activeAnalysis: AbortController | null = null
let activeInterview: AbortController | null = null

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function writeClearJournal(directory: string, journal: ClearJournal): Promise<void> {
  const path = join(directory, 'journal.json')
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(journal, null, 2), { flag: 'wx' })
  await rename(temporary, path)
}

export async function recoverInterruptedDataClear(): Promise<void> {
  const root = dataDirectory()
  const transaction = join(root, clearTransactionName)
  if (!(await pathExists(transaction))) return
  const journal = JSON.parse(
    await readFile(join(transaction, 'journal.json'), 'utf8')
  ) as ClearJournal
  if (
    journal.version !== 1 ||
    !['prepared', 'moved', 'committed'].includes(journal.stage) ||
    !Array.isArray(journal.originals) ||
    journal.originals.some(
      (name) => !managedDataNames.includes(name as (typeof managedDataNames)[number])
    )
  )
    throw new Error('检测到无法识别的数据清理事务，请保留数据目录并联系维护者。')
  if (journal.stage === 'committed') {
    await rm(transaction, { recursive: true, force: true })
    return
  }
  const payload = join(transaction, 'previous')
  for (const name of journal.originals) {
    const backup = join(payload, name)
    if (!(await pathExists(backup))) continue
    await rm(join(root, name), { recursive: true, force: true })
    await rename(backup, join(root, name))
  }
  if (journal.stage === 'moved') {
    for (const name of managedDataNames) {
      if (!journal.originals.includes(name))
        await rm(join(root, name), { recursive: true, force: true })
    }
  }
  await rm(transaction, { recursive: true, force: true })
}

async function clearManagedData(): Promise<Workspace> {
  const root = dataDirectory()
  const transaction = join(root, clearTransactionName)
  if (await pathExists(transaction)) await recoverInterruptedDataClear()
  const originals: string[] = []
  for (const name of managedDataNames) {
    if (await pathExists(join(root, name))) originals.push(name)
  }
  const snapshot = workspace
  const payload = join(transaction, 'previous')
  await mkdir(payload, { recursive: true })
  const journal: ClearJournal = { version: 1, stage: 'prepared', originals }
  await writeClearJournal(transaction, journal)
  try {
    for (const name of originals) await rename(join(root, name), join(payload, name))
    journal.stage = 'moved'
    await writeClearJournal(transaction, journal)
    const cleared = await persist(emptyWorkspace(new Date().toISOString()))
    journal.stage = 'committed'
    await writeClearJournal(transaction, journal)
    await rm(transaction, { recursive: true, force: true }).catch(() => undefined)
    return cleared
  } catch (error) {
    await recoverInterruptedDataClear().catch(() => undefined)
    workspace = snapshot
    throw error
  }
}

async function copyCurrentDataTo(target: string, snapshot: Workspace): Promise<void> {
  const targetWorkspace = join(target, 'workspace-v1.json')
  const targetResumeDirectory = join(target, 'resume-files')
  const targetAISettings = join(target, 'ai-settings-v1.json')
  const workspaceExists = await pathExists(targetWorkspace)
  const resumeDirectoryExists = await pathExists(targetResumeDirectory)
  const aiSettingsExist = await pathExists(targetAISettings)
  if (workspaceExists) {
    try {
      normalizeWorkspace(JSON.parse(await readFile(targetWorkspace, 'utf8')))
    } catch {
      throw new Error('目标目录存在同名但无法识别的数据文件，为避免覆盖，请选择其他目录。')
    }
  } else if (resumeDirectoryExists || aiSettingsExist) {
    throw new Error('目标目录存在与应用数据同名的文件或文件夹，为避免覆盖，请选择其他目录。')
  }
  await mkdir(target, { recursive: true })
  const backupDirectory = join(
    target,
    `.job-agent-backup-${Date.now()}-${randomUUID().slice(0, 8)}`
  )
  const managedPaths = [targetWorkspace, targetResumeDirectory, targetAISettings]
  const backedUp: { original: string; backup: string }[] = []
  const created: string[] = []
  try {
    if (workspaceExists || resumeDirectoryExists || aiSettingsExist) {
      await mkdir(backupDirectory)
      for (const path of managedPaths) {
        if (!(await pathExists(path))) continue
        const backup = join(backupDirectory, path.slice(target.length + 1))
        await rename(path, backup)
        backedUp.push({ original: path, backup })
      }
    }
    await writeFile(targetWorkspace, JSON.stringify(snapshot, null, 2), { flag: 'wx' })
    created.push(targetWorkspace)
    for (const doc of snapshot.resumeDocuments) {
      const source = originalPath(doc)
      await mkdir(targetResumeDirectory, { recursive: true })
      if (!created.includes(targetResumeDirectory)) created.push(targetResumeDirectory)
      await copyFile(source, join(targetResumeDirectory, `${doc.id}.${doc.format}`))
    }
    if (await pathExists(join(dataDirectory(), 'ai-settings-v1.json'))) {
      await copyFile(join(dataDirectory(), 'ai-settings-v1.json'), targetAISettings)
      created.push(targetAISettings)
    }
  } catch (error) {
    for (const path of [...created].reverse()) {
      await rm(path, { recursive: true, force: true }).catch(() => undefined)
    }
    for (const entry of backedUp.reverse()) {
      await rename(entry.backup, entry.original).catch(() => undefined)
    }
    if (backedUp.length)
      await rm(backupDirectory, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

async function persist(next: Workspace): Promise<Workspace> {
  const path = filePath()
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(next, null, 2), { flag: 'wx' })
  await rename(temporary, path)
  workspace = next
  return next
}

function mutate(
  change: (current: Workspace) => Workspace,
  replacement?: Workspace
): Promise<Workspace> {
  const task = queue.then(async () => {
    if (replacement) return persist(replacement)
    if (!workspace) throw new Error('本地数据尚未加载。')
    return persist(change(workspace))
  })
  queue = task.then(
    () => undefined,
    () => undefined
  )
  return task
}

export function registerWorkspaceHandlers(): void {
  ipcMain.handle('jobs:search-online', (_event, keyword: string, city: string) =>
    searchJobsOnline(keyword, city)
  )
  ipcMain.handle('app:get-data-directory', () => dataDirectory())
  ipcMain.handle('app:open-data-directory', async () => {
    const error = await shell.openPath(dataDirectory())
    if (error) throw new Error(`无法打开本地数据目录：${error}`)
  })
  ipcMain.handle('app:choose-data-directory', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择秋招投递助手数据目录',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: '选择此目录',
      defaultPath: dataDirectory()
    })
    return result.canceled || !result.filePaths[0] ? null : resolve(result.filePaths[0])
  })
  ipcMain.handle('app:switch-data-directory', async (_event, selectedDirectory: string) => {
    await queue
    if (!workspace) throw new Error('本地数据尚未加载。')
    if (importingResume || activeAnalysis || activeInterview)
      throw new Error('请等待当前任务完成后再切换数据目录。')
    const target = resolve(selectedDirectory)
    const current = resolve(dataDirectory())
    if (target === current) throw new Error('目标目录就是当前数据目录。')
    if (isSameOrNestedPath(current, target) || isSameOrNestedPath(target, current))
      throw new Error('目标目录不能是当前数据目录或其子目录。')
    const snapshot = workspace
    await copyCurrentDataTo(target, snapshot)
    await persistDataDirectory(target)
    return { directory: target, workspace: snapshot }
  })
  ipcMain.handle('workspace:load', async (_event, legacy: LegacyData) => {
    await queue
    if (workspace) return workspace
    try {
      workspace = normalizeWorkspace(JSON.parse(await readFile(filePath(), 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const imported = record(legacy)
      return persist({
        version: 1,
        companies: normalizeCompanies(imported.companies),
        resume: normalizeResume(imported.resume ?? emptyResume),
        resumeVersions: [],
        resumeDocuments: [],
        applicationIntents: [],
        jobAnalyses: [],
        interviewSessions: []
      })
    }
    return workspace
  })

  ipcMain.handle('workspace:save-companies', (_event, companies: Company[]) =>
    mutate((current) => {
      const normalized = normalizeCompanies(companies)
      const currentJobs = new Set(
        normalized.flatMap((company) => company.jobs.map((job) => `${company.id}:${job.id}`))
      )
      return {
        ...current,
        companies: normalized,
        jobAnalyses: current.jobAnalyses.filter((analysis) =>
          currentJobs.has(`${analysis.companyId}:${analysis.jobId}`)
        )
      }
    })
  )

  ipcMain.handle('workspace:save-resume', (_event, resume: ResumeData) =>
    mutate((current) => {
      const data = normalizeResume(resume)
      return {
        ...current,
        resume: data,
        resumeVersions: [
          { id: randomUUID(), createdAt: new Date().toISOString(), data },
          ...current.resumeVersions
        ]
      }
    })
  )

  ipcMain.handle('resume:import', async () => {
    if (importingResume) throw new Error('已有简历正在解析，请稍候。')
    if (!workspace) throw new Error('本地数据尚未加载。')
    if (workspace.resumeDocuments.length >= MAX_DOCUMENTS)
      throw new Error('最多保存 10 份简历文件，请先删除不再需要的记录。')
    importingResume = true
    try {
      const result = await dialog.showOpenDialog({
        title: '导入简历并解析',
        properties: ['openFile'],
        filters: [{ name: '简历文件（PDF / DOCX）', extensions: ['pdf', 'docx'] }]
      })
      if (result.canceled || !result.filePaths[0]) return null
      const path = result.filePaths[0]
      const format = extname(path).slice(1).toLowerCase()
      if (format !== 'pdf' && format !== 'docx')
        throw new Error('仅支持 PDF 和 DOCX。旧版 DOC 请先另存为 DOCX。')
      const info = await stat(path)
      if (!info.isFile() || info.size <= 0 || info.size > MAX_RESUME_BYTES)
        throw new Error('请选择非空且不超过 10 MB 的简历文件。')
      const bytes = await readFile(path)
      if (bytes.length > MAX_RESUME_BYTES) throw new Error('简历文件超过 10 MB。')
      const parsed = await parseInWorker(bytes, format)
      const doc: ResumeDocument = {
        id: randomUUID(),
        fileName: basename(path),
        format,
        size: bytes.length,
        importedAt: new Date().toISOString(),
        ...parsed,
        selectedFields: resumeKeys.filter((key) => parsed.fields[key].trim()),
        status: 'pending'
      }
      await storeOriginal(doc, bytes)
      try {
        const saved = await mutate((current) => {
          if (current.resumeDocuments.length >= MAX_DOCUMENTS)
            throw new Error('最多保存 10 份简历文件。')
          return { ...current, resumeDocuments: [doc, ...current.resumeDocuments] }
        })
        return { workspace: saved, documentId: doc.id }
      } catch (error) {
        await removeOriginal(doc)
        throw error
      }
    } finally {
      importingResume = false
    }
  })

  const reviewDocument = (
    current: Workspace,
    id: string,
    fields: ResumeData,
    selected: (keyof ResumeData)[]
  ): ResumeDocument => {
    const doc = current.resumeDocuments.find((entry) => entry.id === id)
    if (!doc) throw new Error('简历文件记录不存在，请重新选择。')
    if (!Array.isArray(selected) || selected.some((key) => !resumeKeys.includes(key)))
      throw new Error('校对字段无效。')
    return { ...doc, fields: normalizeResume(fields), selectedFields: [...new Set(selected)] }
  }
  ipcMain.handle(
    'resume:save-review',
    (_event, id: string, fields: ResumeData, selected: (keyof ResumeData)[]) =>
      mutate((current) => {
        const doc = reviewDocument(current, id, fields, selected)
        return {
          ...current,
          resumeDocuments: current.resumeDocuments.map((entry) =>
            entry.id === id ? { ...doc, status: 'pending', confirmedAt: undefined } : entry
          )
        }
      })
  )
  ipcMain.handle(
    'resume:confirm-review',
    (
      _event,
      id: string,
      fields: ResumeData,
      selected: (keyof ResumeData)[],
      currentDraft: ResumeData
    ) =>
      mutate((current) => {
        const doc = reviewDocument(current, id, fields, selected)
        if (!selected.length) throw new Error('请至少选择一项要写入简历的字段。')
        const data = mergeReviewedResume(
          normalizeResume(currentDraft),
          doc.fields,
          doc.selectedFields
        )
        const now = new Date().toISOString()
        return {
          ...current,
          resume: data,
          resumeVersions: [{ id: randomUUID(), createdAt: now, data }, ...current.resumeVersions],
          resumeDocuments: current.resumeDocuments.map((entry) =>
            entry.id === id ? { ...doc, status: 'confirmed', confirmedAt: now } : entry
          )
        }
      })
  )
  ipcMain.handle('resume:open-original', async (_event, id: string) => {
    const doc = workspace?.resumeDocuments.find((entry) => entry.id === id)
    if (!doc) throw new Error('简历文件记录不存在。')
    const error = await shell.openPath(originalPath(doc))
    if (error) throw new Error(`无法打开原文件：${error}`)
  })
  ipcMain.handle('resume:delete', async (_event, id: string) => {
    const doc = workspace?.resumeDocuments.find((entry) => entry.id === id)
    if (!doc) throw new Error('简历文件记录不存在。')
    // Keep a rollback copy until the workspace change succeeds.
    const bytes = await readOriginal(doc).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    })
    await removeOriginal(doc)
    try {
      return await mutate((current) => ({
        ...current,
        resumeDocuments: current.resumeDocuments.filter((entry) => entry.id !== id)
      }))
    } catch (error) {
      if (bytes) await storeOriginal(doc, bytes)
      throw error
    }
  })

  ipcMain.handle('workspace:add-intent', (_event, companyId: string, jobId: string) =>
    mutate((current) => {
      const company = current.companies.find((item) => item.id === companyId)
      const job = company?.jobs.find((item) => item.id === jobId)
      if (!company || !job) throw new Error('岗位已不存在，请刷新后重试。')
      if (
        current.applicationIntents.some(
          (item) => item.companyId === companyId && item.jobId === jobId
        )
      ) {
        throw new Error('这个岗位的投递意向已经记录。')
      }
      return {
        ...current,
        applicationIntents: [
          {
            id: randomUUID(),
            companyId,
            jobId,
            companyName: company.name,
            jobTitle: job.title,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            status: 'intent'
          },
          ...current.applicationIntents
        ]
      }
    })
  )

  ipcMain.handle(
    'application:start-boss',
    async (_event, companyId: string, jobId: string, greetingValue: string) => {
      await queue
      if (!workspace) throw new Error('本地数据尚未加载。')
      const company = workspace.companies.find((item) => item.id === companyId)
      const job = company?.jobs.find((item) => item.id === jobId)
      if (!company || !job) throw new Error('岗位已不存在，请刷新后重试。')
      if (!isBossJobUrl(job.applyUrl))
        throw new Error('该岗位没有有效的 BOSS 直聘 HTTPS 链接，请先编辑岗位信息。')
      const greeting = string(greetingValue).trim().slice(0, 1000)
      if (!greeting) throw new Error('请先填写准备发送的开场语。')
      clipboard.writeText(greeting)
      const openedAt = new Date().toISOString()
      const preparedWorkspace = await mutate((current) => {
        const existing = current.applicationIntents.find(
          (item) => item.companyId === companyId && item.jobId === jobId
        )
        const nextStatus =
          existing && !['intent', 'prepared', 'opened'].includes(existing.status)
            ? existing.status
            : 'opened'
        const prepared = {
          id: existing?.id ?? randomUUID(),
          companyId,
          jobId,
          companyName: company.name,
          jobTitle: job.title,
          createdAt: existing?.createdAt ?? openedAt,
          updatedAt: openedAt,
          status: nextStatus,
          platform: 'boss' as const,
          applyUrl: job.applyUrl,
          greeting,
          openedAt,
          ...(existing?.note ? { note: existing.note } : {}),
          ...(existing?.filledAt ? { filledAt: existing.filledAt } : {}),
          ...(existing?.assistantStatus ? { assistantStatus: existing.assistantStatus } : {}),
          ...(existing?.assistantMessage ? { assistantMessage: existing.assistantMessage } : {}),
          ...(existing?.assistantUpdatedAt
            ? { assistantUpdatedAt: existing.assistantUpdatedAt }
            : {}),
          ...(current.resumeVersions[0]?.id
            ? { resumeVersionId: current.resumeVersions[0].id }
            : existing?.resumeVersionId
              ? { resumeVersionId: existing.resumeVersionId }
              : {})
        }
        return {
          ...current,
          applicationIntents: [
            prepared,
            ...current.applicationIntents.filter(
              (item) => !(item.companyId === companyId && item.jobId === jobId)
            )
          ]
        }
      })
      const application = preparedWorkspace.applicationIntents.find(
        (item) => item.companyId === companyId && item.jobId === jobId
      )!
      const assistantState: { status: BossAssistantEvent['status'] } = { status: 'opening' }
      const sendStatus = (event: BossAssistantEvent): void => {
        assistantState.status = event.status
        if (!_event.sender.isDestroyed()) _event.sender.send('application:boss-status', event)
        void mutate((current) => ({
          ...current,
          applicationIntents: current.applicationIntents.map((item) =>
            item.id === event.applicationId
              ? {
                  ...item,
                  ...(event.status === 'filled' &&
                  ['intent', 'prepared', 'opened'].includes(item.status)
                    ? { status: 'filled' as const, filledAt: event.at }
                    : {}),
                  assistantStatus: event.status,
                  assistantMessage: event.message,
                  assistantUpdatedAt: event.at,
                  updatedAt: event.at
                }
              : item
          )
        })).catch(() => undefined)
      }
      try {
        await openBossApplicationWindow({
          applicationId: application.id,
          url: job.applyUrl,
          greeting,
          parent: BrowserWindow.fromWebContents(_event.sender) ?? undefined,
          onStatus: sendStatus
        })
      } catch (error) {
        await mutate((current) => ({
          ...current,
          applicationIntents: current.applicationIntents.map((item) =>
            item.id === application.id
              ? { ...item, status: 'prepared', updatedAt: new Date().toISOString() }
              : item
          )
        }))
        throw error
      }
      await queue
      return workspace ?? preparedWorkspace
    }
  )

  ipcMain.handle('application:update', (_event, id: string, update: ApplicationUpdate) =>
    mutate((current) => {
      const target = current.applicationIntents.find((item) => item.id === id)
      if (!target) throw new Error('投递记录不存在。')
      if (update.status && !applicationStatuses.includes(update.status))
        throw new Error('投递状态无效。')
      const now = new Date().toISOString()
      return {
        ...current,
        applicationIntents: current.applicationIntents.map((item) =>
          item.id === id
            ? {
                ...item,
                ...(update.status ? { status: update.status } : {}),
                ...(typeof update.note === 'string'
                  ? { note: update.note.trim().slice(0, 2000) }
                  : {}),
                updatedAt: now
              }
            : item
        )
      }
    })
  )

  ipcMain.handle(
    'application:boss-control',
    async (_event, id: string, action: 'refill' | 'copy' | 'stop') => {
      if (!['refill', 'copy', 'stop'].includes(action)) throw new Error('辅助操作无效。')
      const handled = await controlBossApplicationWindow(id, action)
      if (!handled && action === 'copy') {
        const greeting = workspace?.applicationIntents.find((item) => item.id === id)?.greeting
        if (greeting) {
          clipboard.writeText(greeting)
          return true
        }
      }
      return handled
    }
  )

  ipcMain.handle('ai:get-settings', () => getAISettings())
  ipcMain.handle('ai:save-settings', (_event, settings) => saveAISettings(settings))
  ipcMain.handle('ai:test-connection', (_event, settings) => testAIConnection(settings))
  ipcMain.handle(
    'ai:analyze-job',
    async (_event, companyId: string, jobId: string, resume: ResumeData, sourceKey: string) => {
      if (!workspace) throw new Error('本地数据尚未加载。')
      if (activeAnalysis) throw new Error('已有岗位正在分析，请等待或先取消。')
      if (!/^v1-[0-9a-f]{8}$/.test(sourceKey)) throw new Error('分析来源标识无效。')
      const company = workspace.companies.find((item) => item.id === companyId)
      const job = company?.jobs.find((item) => item.id === jobId)
      if (!company || !job) throw new Error('岗位已不存在，请刷新后重试。')
      const normalizedResume = normalizeResume(resume)
      if (analysisSourceKey(job, normalizedResume) !== sourceKey)
        throw new Error('简历或岗位内容已变化，请重新开始分析。')
      const controller = new AbortController()
      activeAnalysis = controller
      try {
        const analysis = await analyzeJobWithAI(
          company,
          job,
          normalizedResume,
          sourceKey,
          controller.signal
        )
        const saved = await mutate((current) => ({
          ...current,
          jobAnalyses: [analysis, ...current.jobAnalyses].slice(0, 100)
        }))
        return { workspace: saved, analysis }
      } finally {
        if (activeAnalysis === controller) activeAnalysis = null
      }
    }
  )
  ipcMain.handle('ai:cancel-analysis', () => {
    if (!activeAnalysis) return false
    activeAnalysis.abort()
    return true
  })

  ipcMain.handle(
    'interview:start',
    async (_event, companyId: string, jobId: string, questionLimit: number) => {
      if (!workspace) throw new Error('本地数据尚未加载。')
      if (activeInterview) throw new Error('已有模拟面试正在进行，请先结束或取消。')
      const company = workspace.companies.find((item) => item.id === companyId)
      const job = company?.jobs.find((item) => item.id === jobId)
      if (!company || !job) throw new Error('岗位已不存在，请刷新后重试。')
      if (!job.jd.trim()) throw new Error('当前岗位没有 JD，无法进行模拟面试。')
      const resume = workspace.resume
      if (!Object.values(resume).some((value) => value.trim()))
        throw new Error('请先在“简历修改”中完善并保存简历资料。')
      const limit = Math.min(10, Math.max(1, Math.trunc(Number(questionLimit) || 5)))
      const controller = new AbortController()
      activeInterview = controller
      try {
        const question = await generateInterviewQuestion(
          company,
          job,
          resume,
          [],
          controller.signal
        )
        const now = new Date().toISOString()
        const session: InterviewSession = {
          id: randomUUID(),
          companyId,
          jobId,
          companyName: company.name,
          jobTitle: job.title,
          model: (await getAISettings()).model,
          createdAt: now,
          updatedAt: now,
          status: 'active',
          questionLimit: limit,
          exchanges: [],
          summary: ''
        }
        const saved = await mutate((current) => ({
          ...current,
          interviewSessions: [session, ...current.interviewSessions].slice(0, 100)
        }))
        return { workspace: saved, session, question }
      } finally {
        if (activeInterview === controller) activeInterview = null
      }
    }
  )

  ipcMain.handle(
    'interview:answer',
    async (_event, sessionId: string, question: string, answer: string) => {
      if (!workspace) throw new Error('本地数据尚未加载。')
      if (activeInterview) throw new Error('已有请求正在处理，请稍候。')
      const session = workspace.interviewSessions.find((item) => item.id === sessionId)
      if (!session || session.status !== 'active') throw new Error('面试会话不存在或已结束。')
      const company = workspace.companies.find((item) => item.id === session.companyId)
      const job = company?.jobs.find((item) => item.id === session.jobId)
      if (!company || !job) throw new Error('岗位已不存在，请刷新后重试。')
      const normalizedQuestion = string(question).trim().slice(0, 2000)
      const normalizedAnswer = string(answer).trim().slice(0, 8000)
      if (!normalizedQuestion || !normalizedAnswer) throw new Error('问题或回答不能为空。')
      const exchange: InterviewExchange = {
        id: randomUUID(),
        question: normalizedQuestion,
        answer: normalizedAnswer,
        feedback: ''
      }
      const transcript = session.exchanges.map((entry) => ({
        question: entry.question,
        answer: entry.answer
      }))
      const isLast = session.exchanges.length + 1 >= session.questionLimit
      const controller = new AbortController()
      activeInterview = controller
      try {
        const updatedAt = new Date().toISOString()
        if (isLast) {
          const { feedback, summary } = await generateInterviewFinish(
            company,
            job,
            workspace.resume,
            transcript,
            exchange,
            controller.signal
          )
          exchange.feedback = feedback
          const saved = await mutate((current) => ({
            ...current,
            interviewSessions: current.interviewSessions.map((item) =>
              item.id === sessionId
                ? {
                    ...item,
                    status: 'completed' as const,
                    exchanges: [...item.exchanges, exchange],
                    summary,
                    updatedAt
                  }
                : item
            )
          }))
          const updated = saved.interviewSessions.find((item) => item.id === sessionId)!
          return {
            workspace: saved,
            session: updated,
            feedback,
            nextQuestion: null,
            completed: true
          }
        }
        const { feedback, question: nextQuestion } = await generateInterviewTurn(
          company,
          job,
          workspace.resume,
          transcript,
          exchange,
          controller.signal
        )
        exchange.feedback = feedback
        const saved = await mutate((current) => ({
          ...current,
          interviewSessions: current.interviewSessions.map((item) =>
            item.id === sessionId
              ? { ...item, exchanges: [...item.exchanges, exchange], updatedAt }
              : item
          )
        }))
        const updated = saved.interviewSessions.find((item) => item.id === sessionId)!
        return {
          workspace: saved,
          session: updated,
          feedback,
          nextQuestion,
          completed: false
        }
      } finally {
        if (activeInterview === controller) activeInterview = null
      }
    }
  )

  ipcMain.handle('interview:finish', async (_event, sessionId: string) => {
    if (!workspace) throw new Error('本地数据尚未加载。')
    if (activeInterview) throw new Error('已有请求正在处理，请稍候。')
    const session = workspace.interviewSessions.find((item) => item.id === sessionId)
    if (!session || session.status !== 'active') throw new Error('面试会话不存在或已结束。')
    const updatedAt = new Date().toISOString()
    if (!session.exchanges.length) {
      const saved = await mutate((current) => ({
        ...current,
        interviewSessions: current.interviewSessions.map((item) =>
          item.id === sessionId ? { ...item, status: 'aborted' as const, updatedAt } : item
        )
      }))
      const updated = saved.interviewSessions.find((item) => item.id === sessionId)!
      return { workspace: saved, session: updated }
    }
    const company = workspace.companies.find((item) => item.id === session.companyId)
    const job = company?.jobs.find((item) => item.id === session.jobId)
    if (!company || !job) throw new Error('岗位已不存在，请刷新后重试。')
    const controller = new AbortController()
    activeInterview = controller
    try {
      const summary = await generateInterviewSummary(
        company,
        job,
        workspace.resume,
        session.exchanges.map((entry) => ({ question: entry.question, answer: entry.answer })),
        controller.signal
      )
      const saved = await mutate((current) => ({
        ...current,
        interviewSessions: current.interviewSessions.map((item) =>
          item.id === sessionId
            ? { ...item, status: 'completed' as const, summary, updatedAt }
            : item
        )
      }))
      const updated = saved.interviewSessions.find((item) => item.id === sessionId)!
      return { workspace: saved, session: updated }
    } finally {
      if (activeInterview === controller) activeInterview = null
    }
  })

  ipcMain.handle('interview:cancel', () => {
    if (!activeInterview) return false
    activeInterview.abort()
    return true
  })

  ipcMain.handle('workspace:backup', async () => {
    await queue
    if (!workspace) throw new Error('本地数据尚未加载。')
    const result = await dialog.showSaveDialog({
      title: '备份本地数据',
      defaultPath: '秋招投递助手-备份.json',
      filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return false
    // Snapshot after the native dialog closes; include originals so the backup is portable.
    await queue
    const snapshot = workspace
    const resumeFiles: Record<string, string> = {}
    for (const doc of snapshot.resumeDocuments)
      resumeFiles[doc.id] = (await readOriginal(doc)).toString('base64')
    await writeFile(result.filePath, JSON.stringify({ ...snapshot, resumeFiles }, null, 2), 'utf8')
    return true
  })

  ipcMain.handle('workspace:restore', async () => {
    const result = await dialog.showOpenDialog({
      title: '恢复本地数据',
      properties: ['openFile'],
      filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    if (importingResume) throw new Error('请等待当前简历解析完成后再恢复备份。')
    if ((await stat(result.filePaths[0])).size > 150 * 1024 * 1024)
      throw new Error('备份超过 150 MB，无法恢复。')
    const source = record(JSON.parse(await readFile(result.filePaths[0], 'utf8')))
    const restored = normalizeWorkspace(source)
    const originals = record(source.resumeFiles)
    const staged: ResumeDocument[] = []
    const previousDocuments = workspace?.resumeDocuments ?? []
    try {
      for (const doc of restored.resumeDocuments) {
        const encoded = originals[doc.id]
        if (
          typeof encoded !== 'string' ||
          encoded.length > Math.ceil(MAX_RESUME_BYTES / 3) * 4 ||
          !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
        )
          throw new Error('备份缺少有效的简历原文件。')
        const bytes = Buffer.from(encoded, 'base64')
        if (
          bytes.length !== doc.size ||
          (doc.format === 'pdf'
            ? !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))
            : bytes.length < 2 || bytes.readUInt16LE(0) !== 0x4b50)
        )
          throw new Error('备份中的简历原文件与记录不符。')
        doc.id = randomUUID()
        await storeOriginal(doc, bytes)
        staged.push(doc)
      }
      const saved = await mutate(() => restored, restored)
      // Old originals are no longer referenced after a successful replacement.
      await Promise.allSettled(previousDocuments.map(removeOriginal))
      return saved
    } catch (error) {
      await Promise.all(staged.map(removeOriginal))
      throw error
    }
  })

  ipcMain.handle('workspace:clear-all', async () => {
    const task = queue.then(async () => {
      if (!workspace) throw new Error('本地数据尚未加载。')
      if (importingResume || activeAnalysis || activeInterview)
        throw new Error('请等待当前简历解析、岗位分析或模拟面试完成后再清除数据。')
      return clearManagedData()
    })
    queue = task.then(
      () => undefined,
      () => undefined
    )
    return task
  })
}
