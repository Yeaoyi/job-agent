import { safeStorage } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  AISettings,
  AISettingsUpdate,
  Company,
  InterviewExchange,
  Job,
  JobAIAnalysis,
  ResumeData
} from '../shared/data'
import { dataDirectory } from './storage'

type StoredAISettings = {
  version: 1
  baseUrl: string
  model: string
  encryptedApiKey?: string
}

const defaultSettings = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-5-mini'
}

const settingsPath = (): string => join(dataDirectory(), 'ai-settings-v1.json')
const text = (value: unknown, max = 1200): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

function validateBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('模型服务地址无效。')
  }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  if (url.protocol !== 'https:' && !localHttp)
    throw new Error('模型服务必须使用 HTTPS；本机模型可使用 localhost HTTP。')
  if (url.username || url.password || url.search || url.hash)
    throw new Error('模型服务地址不能包含账号、查询参数或片段。')
  return url.toString().replace(/\/$/, '')
}

function normalizeInput(value: AISettingsUpdate): Pick<StoredAISettings, 'baseUrl' | 'model'> {
  const model = text(value.model, 120)
  if (!model) throw new Error('请填写模型名称。')
  return { baseUrl: validateBaseUrl(value.baseUrl), model }
}

async function readStored(): Promise<StoredAISettings> {
  try {
    const parsed = JSON.parse(await readFile(settingsPath(), 'utf8')) as Partial<StoredAISettings>
    return {
      version: 1,
      baseUrl: validateBaseUrl(parsed.baseUrl || defaultSettings.baseUrl),
      model: text(parsed.model, 120) || defaultSettings.model,
      ...(typeof parsed.encryptedApiKey === 'string'
        ? { encryptedApiKey: parsed.encryptedApiKey }
        : {})
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, ...defaultSettings }
    }
    throw error
  }
}

async function persist(settings: StoredAISettings): Promise<void> {
  const path = settingsPath()
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(settings, null, 2), { flag: 'wx' })
  await rename(temporary, path)
}

function decryptKey(settings: StoredAISettings): string {
  if (!settings.encryptedApiKey) return ''
  if (!safeStorage.isEncryptionAvailable())
    throw new Error('当前系统无法使用安全凭据存储，API Key 未被读取。')
  try {
    return safeStorage.decryptString(Buffer.from(settings.encryptedApiKey, 'base64'))
  } catch {
    throw new Error('API Key 无法解密，请在设置中重新填写。')
  }
}

async function resolveRequestSettings(update?: AISettingsUpdate): Promise<{
  baseUrl: string
  model: string
  apiKey: string
}> {
  const stored = await readStored()
  const normalized = update ? normalizeInput(update) : stored
  const apiKey = text(update?.apiKey, 500) || decryptKey(stored)
  if (!apiKey) throw new Error('请先填写并保存 API Key。')
  return { ...normalized, apiKey }
}

export async function getAISettings(): Promise<AISettings> {
  const stored = await readStored()
  return {
    baseUrl: stored.baseUrl,
    model: stored.model,
    hasApiKey: Boolean(stored.encryptedApiKey)
  }
}

export async function saveAISettings(update: AISettingsUpdate): Promise<AISettings> {
  const current = await readStored()
  const normalized = normalizeInput(update)
  let encryptedApiKey = update.clearApiKey ? undefined : current.encryptedApiKey
  const apiKey = text(update.apiKey, 500)
  if (apiKey) {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('当前系统无法使用安全凭据存储，未保存 API Key。')
    encryptedApiKey = safeStorage.encryptString(apiKey).toString('base64')
  }
  const saved: StoredAISettings = { version: 1, ...normalized, encryptedApiKey }
  await persist(saved)
  return { ...normalized, hasApiKey: Boolean(encryptedApiKey) }
}

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/$/, '')}/${path}`
}

async function request(
  url: string,
  init: RequestInit,
  signal?: AbortSignal
): Promise<{ response: Response; body: string }> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), 60_000)
  const abort = (): void => timeout.abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const response = await fetch(url, { ...init, signal: timeout.signal, redirect: 'error' })
    const body = (await response.text()).slice(0, 100_000)
    if (!response.ok) {
      if (response.status === 401) throw new Error('API Key 无效或没有访问权限。')
      if (response.status === 429) throw new Error('模型服务请求过于频繁或额度不足。')
      throw new Error(`模型服务返回 ${response.status}：${text(body, 300) || '请求失败'}`)
    }
    return { response, body }
  } catch (error) {
    if (timeout.signal.aborted) {
      if (signal?.aborted) throw new Error('分析已取消。')
      throw new Error('模型服务连接超时。')
    }
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export async function testAIConnection(
  update: AISettingsUpdate
): Promise<{ ok: true; model: string }> {
  const settings = await resolveRequestSettings(update)
  const { body } = await request(endpoint(settings.baseUrl, 'models'), {
    method: 'GET',
    headers: { Authorization: `Bearer ${settings.apiKey}` }
  })
  const models = (() => {
    try {
      return (JSON.parse(body) as { data?: unknown }).data
    } catch {
      return null
    }
  })()
  if (
    Array.isArray(models) &&
    models.length > 0 &&
    !models.some((item) => text((item as { id?: unknown }).id, 120) === settings.model)
  ) {
    throw new Error(`连接成功，但模型列表中没有“${settings.model}”。请检查模型名称。`)
  }
  return { ok: true, model: settings.model }
}

function resumeForModel(resume: ResumeData): Record<string, string> {
  return {
    targetRole: text(resume.targetRole, 300),
    city: text(resume.city, 100),
    summary: text(resume.summary, 3000),
    education: text(resume.education, 5000),
    experience: text(resume.experience, 12_000),
    skills: text(resume.skills, 5000)
  }
}

function outputText(payload: unknown): string {
  const data = payload as { output_text?: unknown; output?: unknown }
  if (typeof data.output_text === 'string') return data.output_text
  if (!Array.isArray(data.output)) return ''
  for (const item of data.output) {
    const content = (item as { content?: unknown }).content
    if (!Array.isArray(content)) continue
    for (const part of content) {
      const value = (part as { text?: unknown }).text
      if (typeof value === 'string') return value
    }
  }
  return ''
}

function stringList(value: unknown, limit: number): string[] {
  return Array.isArray(value)
    ? value
        .map((item) => text(item, 500))
        .filter(Boolean)
        .slice(0, limit)
    : []
}

function objectList(
  value: unknown,
  rightKey: 'evidence' | 'reason',
  limit: number
): { requirement: string; evidence: string }[] | { requirement: string; reason: string }[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      const entry = item as Record<string, unknown>
      return { requirement: text(entry.requirement, 300), [rightKey]: text(entry[rightKey], 1000) }
    })
    .filter((item) => item.requirement && item[rightKey])
    .slice(0, limit) as
    { requirement: string; evidence: string }[] | { requirement: string; reason: string }[]
}

export async function analyzeJobWithAI(
  company: Company,
  job: Job,
  resume: ResumeData,
  sourceKey: string,
  signal: AbortSignal
): Promise<JobAIAnalysis> {
  if (!job.jd.trim()) throw new Error('当前岗位没有 JD，无法进行 AI 分析。')
  const safeResume = resumeForModel(resume)
  if (!Object.values(safeResume).some((value) => value.trim()))
    throw new Error('请先完善并保存简历资料。')
  const settings = await resolveRequestSettings()
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'requirements', 'matched', 'gaps', 'suggestions'],
    properties: {
      summary: { type: 'string' },
      requirements: { type: 'array', items: { type: 'string' } },
      matched: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['requirement', 'evidence'],
          properties: { requirement: { type: 'string' }, evidence: { type: 'string' } }
        }
      },
      gaps: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['requirement', 'reason'],
          properties: { requirement: { type: 'string' }, reason: { type: 'string' } }
        }
      },
      suggestions: { type: 'array', items: { type: 'string' } }
    }
  }
  const { body } = await request(
    endpoint(settings.baseUrl, 'responses'),
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${settings.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: settings.model,
        store: false,
        input: [
          {
            role: 'developer',
            content:
              '你是谨慎的求职分析助手。只依据给定 JD 和简历事实分析，不得编造经历，不输出匹配分数。简历未提及只能标记为待核对，不能断言候选人不具备。使用简体中文。'
          },
          {
            role: 'user',
            content: JSON.stringify({
              company: text(company.name, 300),
              job: {
                title: text(job.title, 300),
                type: text(job.type, 200),
                jd: text(job.jd, 15_000)
              },
              resume: safeResume
            })
          }
        ],
        text: { format: { type: 'json_schema', name: 'job_match_analysis', strict: true, schema } },
        max_output_tokens: 1800
      })
    },
    signal
  )
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(outputText(JSON.parse(body))) as Record<string, unknown>
  } catch {
    throw new Error('模型返回的分析格式无效，请重试或更换模型。')
  }
  const summary = text(parsed.summary, 2000)
  if (!summary) throw new Error('模型没有返回有效的分析摘要。')
  return {
    id: randomUUID(),
    companyId: company.id,
    jobId: job.id,
    createdAt: new Date().toISOString(),
    model: settings.model,
    sourceKey,
    summary,
    requirements: stringList(parsed.requirements, 12),
    matched: objectList(parsed.matched, 'evidence', 12) as {
      requirement: string
      evidence: string
    }[],
    gaps: objectList(parsed.gaps, 'reason', 12) as { requirement: string; reason: string }[],
    suggestions: stringList(parsed.suggestions, 10)
  }
}

type InterviewTranscript = { question: string; answer: string }[]

const interviewPersona =
  '你是一名谨慎、有依据的模拟面试官。你只能依据给定的岗位 JD 和候选人简历中真实存在的经历提问与评价；不得编造候选人的经历、技能或教育背景，不得虚构岗位要求，也不得把简历未提及的内容当作既定事实。反馈只作为练习参考，不代表真实招聘评价。全程使用简体中文。'

function interviewContext(
  company: Company,
  job: Job,
  resume: ResumeData,
  transcript: InterviewTranscript,
  latest?: InterviewExchange
): Record<string, unknown> {
  return {
    company: text(company.name, 300),
    job: { title: text(job.title, 300), type: text(job.type, 200), jd: text(job.jd, 15_000) },
    resume: resumeForModel(resume),
    transcript: transcript.map((entry) => ({
      question: text(entry.question, 2000),
      answer: text(entry.answer, 8000)
    })),
    ...(latest
      ? { latest: { question: text(latest.question, 2000), answer: text(latest.answer, 8000) } }
      : {})
  }
}

async function interviewRequest(
  input: Record<string, unknown>,
  instruction: string,
  schema: Record<string, unknown>,
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const settings = await resolveRequestSettings()
  const { body } = await request(
    endpoint(settings.baseUrl, 'responses'),
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${settings.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: settings.model,
        store: false,
        input: [
          { role: 'developer', content: `${interviewPersona}\n${instruction}` },
          { role: 'user', content: JSON.stringify(input) }
        ],
        text: {
          format: { type: 'json_schema', name: 'mock_interview', strict: true, schema }
        },
        max_output_tokens: 1200
      })
    },
    signal
  )
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(outputText(JSON.parse(body))) as Record<string, unknown>
  } catch {
    throw new Error('模型返回的面试内容格式无效，请重试或更换模型。')
  }
  return parsed
}

export async function generateInterviewQuestion(
  company: Company,
  job: Job,
  resume: ResumeData,
  transcript: InterviewTranscript,
  signal: AbortSignal
): Promise<string> {
  const parsed = await interviewRequest(
    interviewContext(company, job, resume, transcript),
    '请基于岗位要求与简历中真实存在的经历，提出第一个（或下一个）具体的面试问题。问题要贴近该岗位，不设定简历或 JD 中不存在的前提。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['question'],
      properties: { question: { type: 'string' } }
    },
    signal
  )
  const question = text(parsed.question, 2000)
  if (!question) throw new Error('模型没有返回有效的问题。')
  return question
}

export async function generateInterviewTurn(
  company: Company,
  job: Job,
  resume: ResumeData,
  transcript: InterviewTranscript,
  latest: InterviewExchange,
  signal: AbortSignal
): Promise<{ feedback: string; question: string }> {
  const parsed = await interviewRequest(
    interviewContext(company, job, resume, transcript, latest),
    '请对候选人的「最新回答」给出有依据的反馈：指出它与岗位 JD、简历经历的关联、亮点和可改进处，并给出下一个面试问题。反馈不得编造简历未提及的内容。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['feedback', 'question'],
      properties: { feedback: { type: 'string' }, question: { type: 'string' } }
    },
    signal
  )
  const feedback = text(parsed.feedback, 4000)
  const question = text(parsed.question, 2000)
  if (!feedback || !question) throw new Error('模型没有返回有效的反馈或下一题。')
  return { feedback, question }
}

export async function generateInterviewFinish(
  company: Company,
  job: Job,
  resume: ResumeData,
  transcript: InterviewTranscript,
  latest: InterviewExchange,
  signal: AbortSignal
): Promise<{ feedback: string; summary: string }> {
  const parsed = await interviewRequest(
    interviewContext(company, job, resume, transcript, latest),
    '请对候选人的「最新回答」给出简短反馈，并基于整场面试给出总体总结：概括表现亮点、可提升方向，以及针对该岗位的后续准备建议。总结只基于真实发生的内容。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['feedback', 'summary'],
      properties: { feedback: { type: 'string' }, summary: { type: 'string' } }
    },
    signal
  )
  const feedback = text(parsed.feedback, 4000)
  const summary = text(parsed.summary, 4000)
  if (!feedback || !summary) throw new Error('模型没有返回有效的反馈或总结。')
  return { feedback, summary }
}

export async function generateInterviewSummary(
  company: Company,
  job: Job,
  resume: ResumeData,
  transcript: InterviewTranscript,
  signal: AbortSignal
): Promise<string> {
  const parsed = await interviewRequest(
    interviewContext(company, job, resume, transcript),
    '请基于整场面试给出总体总结：概括表现亮点、可提升方向，以及针对该岗位的后续准备建议。总结只基于真实发生的内容。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['summary'],
      properties: { summary: { type: 'string' } }
    },
    signal
  )
  const summary = text(parsed.summary, 4000)
  if (!summary) throw new Error('模型没有返回有效的总结。')
  return summary
}
