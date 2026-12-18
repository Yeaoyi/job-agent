export type Job = {
  id: string
  title: string
  type: string
  salary: string
  jd: string
  applyUrl: string
}

export type OnlineJobSearchResult = {
  id: string
  title: string
  summary: string
  url: string
  source: string
}

export type OnlineJobSearchResponse = {
  query: string
  searchedAt: string
  results: OnlineJobSearchResult[]
}

export type Company = {
  id: string
  name: string
  industry: string
  city: string
  recruitmentUrl: string
  jobs: Job[]
}

export type ResumeData = {
  name: string
  phone: string
  targetRole: string
  city: string
  email: string
  summary: string
  experience: string
  skills: string
  education: string
}

export type ResumeDocument = {
  id: string
  fileName: string
  format: 'pdf' | 'docx'
  size: number
  importedAt: string
  rawText: string
  warnings: string[]
  fields: ResumeData
  selectedFields: (keyof ResumeData)[]
  status: 'pending' | 'confirmed'
  confirmedAt?: string
}

export type ResumeVersion = {
  id: string
  createdAt: string
  data: ResumeData
}

export type InterviewExchange = {
  id: string
  question: string
  answer: string
  feedback: string
}

export type InterviewSession = {
  id: string
  companyId: string
  jobId: string
  companyName: string
  jobTitle: string
  model: string
  createdAt: string
  updatedAt: string
  status: 'active' | 'completed' | 'aborted'
  questionLimit: number
  exchanges: InterviewExchange[]
  summary: string
}

export type ApplicationStatus =
  'intent' | 'prepared' | 'opened' | 'filled' | 'sent' | 'communicating' | 'interview' | 'ended'

export type BossAssistantStatus =
  | 'opening'
  | 'waiting-login'
  | 'waiting-verification'
  | 'finding-input'
  | 'filled'
  | 'manual-required'
  | 'closed'
  | 'stopped'

export type BossAssistantEvent = {
  applicationId: string
  status: BossAssistantStatus
  message: string
  at: string
}

export type ApplicationIntent = {
  id: string
  companyId: string
  jobId: string
  companyName: string
  jobTitle: string
  createdAt: string
  updatedAt: string
  status: ApplicationStatus
  platform?: 'boss'
  applyUrl?: string
  greeting?: string
  openedAt?: string
  filledAt?: string
  resumeVersionId?: string
  note?: string
  assistantStatus?: BossAssistantStatus
  assistantMessage?: string
  assistantUpdatedAt?: string
}

export type ApplicationUpdate = {
  status?: ApplicationStatus
  note?: string
}

export type AISettings = {
  baseUrl: string
  model: string
  hasApiKey: boolean
}

export type AISettingsUpdate = {
  baseUrl: string
  model: string
  apiKey?: string
  clearApiKey?: boolean
}

export type AIAnalysisEvidence = {
  requirement: string
  evidence: string
}

export type AIAnalysisGap = {
  requirement: string
  reason: string
}

export type JobAIAnalysis = {
  id: string
  companyId: string
  jobId: string
  createdAt: string
  model: string
  sourceKey: string
  summary: string
  requirements: string[]
  matched: AIAnalysisEvidence[]
  gaps: AIAnalysisGap[]
  suggestions: string[]
}

export type Workspace = {
  version: 1
  clearedAt?: string
  companies: Company[]
  resume: ResumeData
  resumeVersions: ResumeVersion[]
  applicationIntents: ApplicationIntent[]
  resumeDocuments: ResumeDocument[]
  jobAnalyses: JobAIAnalysis[]
  interviewSessions: InterviewSession[]
}

export type LegacyData = { companies?: Company[]; resume?: ResumeData }

export type WorkspaceAPI = {
  load: (legacy: LegacyData) => Promise<Workspace>
  saveCompanies: (companies: Company[]) => Promise<Workspace>
  saveResume: (resume: ResumeData) => Promise<Workspace>
  importResume: () => Promise<{ workspace: Workspace; documentId: string } | null>
  saveResumeReview: (
    id: string,
    fields: ResumeData,
    selected: (keyof ResumeData)[]
  ) => Promise<Workspace>
  confirmResumeReview: (
    id: string,
    fields: ResumeData,
    selected: (keyof ResumeData)[],
    currentDraft: ResumeData
  ) => Promise<Workspace>
  openResumeOriginal: (id: string) => Promise<void>
  deleteResumeDocument: (id: string) => Promise<Workspace>
  addIntent: (companyId: string, jobId: string) => Promise<Workspace>
  startBossApplication: (companyId: string, jobId: string, greeting: string) => Promise<Workspace>
  updateApplication: (id: string, update: ApplicationUpdate) => Promise<Workspace>
  controlBossApplication: (id: string, action: 'refill' | 'copy' | 'stop') => Promise<boolean>
  onBossApplicationStatus: (listener: (event: BossAssistantEvent) => void) => () => void
  searchJobsOnline: (keyword: string, city: string) => Promise<OnlineJobSearchResponse>
  getAISettings: () => Promise<AISettings>
  getDataDirectory: () => Promise<string>
  openDataDirectory: () => Promise<void>
  chooseDataDirectory: () => Promise<string | null>
  switchDataDirectory: (directory: string) => Promise<{ directory: string; workspace: Workspace }>
  saveAISettings: (settings: AISettingsUpdate) => Promise<AISettings>
  testAIConnection: (settings: AISettingsUpdate) => Promise<{ ok: true; model: string }>
  analyzeJob: (
    companyId: string,
    jobId: string,
    resume: ResumeData,
    sourceKey: string
  ) => Promise<{ workspace: Workspace; analysis: JobAIAnalysis }>
  cancelJobAnalysis: () => Promise<boolean>
  startInterview: (
    companyId: string,
    jobId: string,
    questionLimit: number
  ) => Promise<{ workspace: Workspace; session: InterviewSession; question: string }>
  answerInterview: (
    sessionId: string,
    question: string,
    answer: string
  ) => Promise<{
    workspace: Workspace
    session: InterviewSession
    feedback: string
    nextQuestion: string | null
    completed: boolean
  }>
  finishInterview: (
    sessionId: string
  ) => Promise<{ workspace: Workspace; session: InterviewSession }>
  cancelInterview: () => Promise<boolean>
  backup: () => Promise<boolean>
  restore: () => Promise<Workspace | null>
  clearAllData: () => Promise<Workspace>
}
