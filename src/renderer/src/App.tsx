import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode
} from 'react'
import * as XLSX from 'xlsx'
import {
  ArrowUpRight,
  AlertCircle,
  BriefcaseBusiness,
  Building2,
  Check,
  CheckCircle2,
  CircleHelp,
  ClipboardCopy,
  ClipboardList,
  FilePenLine,
  FileUp,
  Globe2,
  Link2,
  MapPin,
  MessagesSquare,
  Moon,
  Pencil,
  Pin,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Download,
  FolderOpen,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Square,
  X
} from 'lucide-react'
import IndustryFilter from './components/IndustryFilter'
import ResumeUpload, { type ReviewDraft } from './components/ResumeUpload'
import { emptyResume } from '../../shared/resume'
import { analyzeJobMatch } from '../../shared/job-analysis'
import { analysisSourceKey } from '../../shared/analysis-source'
import { prepareBossApplication } from '../../shared/boss-application'
import type {
  AISettings,
  ApplicationIntent,
  ApplicationStatus,
  BossAssistantEvent,
  Company,
  InterviewSession,
  Job,
  OnlineJobSearchResponse,
  ResumeData,
  Workspace
} from '../../shared/data'
import { dataAPI } from './workspace-api'

type Page =
  'companies' | 'resume-edit' | 'resume-upload' | 'applications' | 'interview' | 'settings'
type Theme = 'light' | 'dark' | 'system'
type Preferences = {
  localOnly: boolean
  protectSensitiveFields: boolean
  saveHistory: boolean
  pinSidebarOpen: boolean
}
type SelectedJob = { company: Company; job: Job }
type RawRow = Record<string, unknown>

const companiesKey = 'job-agent.companies.v1'
const themeKey = 'job-agent.theme.v1'
const resumeKey = 'job-agent.resume.v1'
const resumeDraftKey = 'job-agent.resume-draft.v1'
const clearMarkerKey = 'job-agent.last-clear.v1'
const prefsKey = 'job-agent.preferences.v1'
const defaultAISettings: AISettings = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-5-mini',
  hasApiKey: false
}

const applicationStatusOptions: { value: ApplicationStatus; label: string }[] = [
  { value: 'intent', label: '已记录' },
  { value: 'prepared', label: '已准备' },
  { value: 'opened', label: '已打开' },
  { value: 'filled', label: '已填入' },
  { value: 'sent', label: '已发送' },
  { value: 'communicating', label: '沟通中' },
  { value: 'interview', label: '面试中' },
  { value: 'ended', label: '已结束' }
]

const starterCompanies: Company[] = [
  {
    id: 'demo-chenhai',
    name: '澄海智能',
    industry: '人工智能',
    city: '上海',
    recruitmentUrl: 'https://careers.example.com',
    jobs: [
      {
        id: 'demo-chenhai-frontend',
        title: '前端开发工程师',
        type: '校招 · 全职',
        salary: '18–25K · 15薪',
        jd: '参与智能协作产品的前端研发与体验优化。要求熟悉 React、TypeScript，理解组件化开发与浏览器基础；有数据可视化或桌面端经验优先。',
        applyUrl: 'https://careers.example.com'
      },
      {
        id: 'demo-chenhai-agent',
        title: 'Agent 应用开发实习生',
        type: '实习',
        salary: '面议',
        jd: '参与大语言模型应用与工具调用流程设计。关注提示词工程、检索增强生成和可靠性评估；能够清晰表达技术方案并持续迭代。',
        applyUrl: 'https://careers.example.com'
      }
    ]
  },
  {
    id: 'demo-zhixu',
    name: '知序科技',
    industry: '企业软件',
    city: '杭州',
    recruitmentUrl: 'https://careers.example.com',
    jobs: [
      {
        id: 'demo-zhixu-product',
        title: '产品研发工程师',
        type: '校招 · 全职',
        salary: '16–22K',
        jd: '负责企业协同平台的功能设计与实现，参与需求拆解、接口联调和质量保障。熟悉一种现代前端框架，具备良好的沟通和文档习惯。',
        applyUrl: 'https://careers.example.com'
      }
    ]
  },
  {
    id: 'demo-yunzhan',
    name: '云栈数据',
    industry: '云计算',
    city: '深圳',
    recruitmentUrl: 'https://careers.example.com',
    jobs: [
      {
        id: 'demo-yunzhan-platform',
        title: '软件研发工程师',
        type: '校招 · 全职',
        salary: '20–28K',
        jd: '参与云平台研发工具建设，协助完善服务端 API 与开发者体验。熟悉 Java、Go 或 TypeScript 中的一种，具备数据结构和网络基础。',
        applyUrl: 'https://careers.example.com'
      }
    ]
  }
]

const defaultPreferences: Preferences = {
  localOnly: true,
  protectSensitiveFields: true,
  saveHistory: true,
  pinSidebarOpen: false
}

function readSaved<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : (JSON.parse(value) as T)
  } catch {
    return fallback
  }
}

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '请稍后重试。'
}

function App(): ReactNode {
  const [page, setPage] = useState<Page>('companies')
  const [companies, setCompanies] = useState<Company[]>(() =>
    readSaved(companiesKey, starterCompanies)
  )
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [dataReady, setDataReady] = useState(false)
  const [initializationError, setInitializationError] = useState('')
  const agentStatus = initializationError ? 'error' : dataReady ? 'ready' : 'loading'
  const agentStatusLabel = initializationError
    ? 'Agent 未就绪'
    : dataReady
      ? 'Agent 就绪'
      : 'Agent 初始化中'
  const agentStatusDescription = initializationError
    ? `本地工作区加载失败：${initializationError}`
    : dataReady
      ? '本地工作区已就绪；可在岗位详情中主动运行单岗位 AI 分析。'
      : '正在加载本地工作区，请稍候。'
  const [editingCompany, setEditingCompany] = useState<Company | null>(null)
  const [editingJob, setEditingJob] = useState<{ companyId: string; job: Job } | null>(null)
  const [theme, setTheme] = useState<Theme>(() => readSaved(themeKey, 'system'))
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches
  )
  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme
  const [resume, setResume] = useState<ResumeData>(() => readSaved(resumeKey, emptyResume))
  const [preferences, setPreferences] = useState<Preferences>(() => ({
    ...defaultPreferences,
    ...readSaved<Partial<Preferences>>(prefsKey, {})
  }))
  const [query, setQuery] = useState('')
  const [industryFilter, setIndustryFilter] = useState('全部行业')
  const [onlineKeyword, setOnlineKeyword] = useState('')
  const [onlineCity, setOnlineCity] = useState('')
  const [onlineSearch, setOnlineSearch] = useState<OnlineJobSearchResponse | null>(null)
  const [onlineSearchBusy, setOnlineSearchBusy] = useState(false)
  const [onlineSearchError, setOnlineSearchError] = useState('')
  const [selectedJob, setSelectedJob] = useState<SelectedJob | null>(null)
  const jobAnalysis = selectedJob ? analyzeJobMatch(selectedJob.job, resume) : null
  const currentAnalysisSource = selectedJob ? analysisSourceKey(selectedJob.job, resume) : ''
  const savedAIAnalysis = selectedJob
    ? (workspace?.jobAnalyses.find((analysis) => analysis.jobId === selectedJob.job.id) ?? null)
    : null
  const savedAIHistory = selectedJob
    ? (workspace?.jobAnalyses.filter((analysis) => analysis.jobId === selectedJob.job.id) ?? [])
    : []
  const aiAnalysisStale = Boolean(
    savedAIAnalysis && savedAIAnalysis.sourceKey !== currentAnalysisSource
  )
  const [isJobDetailClosing, setIsJobDetailClosing] = useState(false)
  const [applyJob, setApplyJob] = useState<SelectedJob | null>(null)
  const applicationPreparation = applyJob
    ? prepareBossApplication(applyJob.company, applyJob.job, resume)
    : null
  const [applicationGreeting, setApplicationGreeting] = useState('')
  const [applicationConfirmed, setApplicationConfirmed] = useState(false)
  const [applicationBusy, setApplicationBusy] = useState(false)
  const [applicationFilter, setApplicationFilter] = useState<ApplicationStatus | 'all'>('all')
  const [applicationQuery, setApplicationQuery] = useState('')
  const [applicationSavingId, setApplicationSavingId] = useState('')
  const [bossAssistantEvents, setBossAssistantEvents] = useState<
    Record<string, BossAssistantEvent>
  >({})
  const [toast, setToast] = useState('')
  const [resumeBusy, setResumeBusy] = useState(false)
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, ReviewDraft>>({})
  const [reviewDocumentId, setReviewDocumentId] = useState('')
  const [savedResume, setSavedResume] = useState(false)
  const [aiSettings, setAISettings] = useState<AISettings>(defaultAISettings)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [aiSettingsBusy, setAISettingsBusy] = useState(false)
  const [aiAnalysisBusy, setAIAnalysisBusy] = useState(false)
  const [aiAnalysisError, setAIAnalysisError] = useState('')
  const [aiConsentOpen, setAIConsentOpen] = useState(false)
  const [interviewSession, setInterviewSession] = useState<InterviewSession | null>(null)
  const [interviewQuestion, setInterviewQuestion] = useState('')
  const [interviewFeedback, setInterviewFeedback] = useState('')
  const [interviewAnswer, setInterviewAnswer] = useState('')
  const [interviewBusy, setInterviewBusy] = useState(false)
  const [interviewError, setInterviewError] = useState('')
  const [interviewJobKey, setInterviewJobKey] = useState('')
  const [interviewQuestionLimit, setInterviewQuestionLimit] = useState(5)
  const [dataDirectory, setDataDirectory] = useState('读取中…')
  const [dataDirectoryTarget, setDataDirectoryTarget] = useState('')
  const [dataDirectoryBusy, setDataDirectoryBusy] = useState(false)
  const [clearDataOpen, setClearDataOpen] = useState(false)
  const [clearDataConfirmation, setClearDataConfirmation] = useState('')
  const [clearDataBusy, setClearDataBusy] = useState(false)
  const [sidebarHovered, setSidebarHovered] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const jobDetailCloseTimer = useRef<number | null>(null)
  const themeTransitionTimer = useRef<number | null>(null)
  const themeInitialized = useRef(false)
  const requestedPage = useRef<Page>('companies')

  const navigateTo = (nextPage: Page): void => {
    if (nextPage === requestedPage.current) return
    requestedPage.current = nextPage
    setPage(nextPage)
  }

  const openApplicationPreparation = (selection: SelectedJob): void => {
    const preparation = prepareBossApplication(selection.company, selection.job, resume)
    setApplyJob(selection)
    setApplicationGreeting(preparation.greeting)
    setApplicationConfirmed(false)
  }

  const closeJobDetails = useCallback(
    (afterClose?: () => void): void => {
      if (!selectedJob || isJobDetailClosing) return
      setIsJobDetailClosing(true)
      jobDetailCloseTimer.current = window.setTimeout(() => {
        setSelectedJob(null)
        setIsJobDetailClosing(false)
        jobDetailCloseTimer.current = null
        afterClose?.()
      }, 210)
    },
    [isJobDetailClosing, selectedJob]
  )

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = (event: MediaQueryListEvent): void => setSystemDark(event.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    let active = true
    dataAPI
      .getAISettings()
      .then((settings) => {
        if (active) setAISettings(settings)
      })
      .catch((error) => {
        if (active) setToast(`读取模型配置失败：${errorMessage(error)}`)
      })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    dataAPI
      .getDataDirectory()
      .then(setDataDirectory)
      .catch(() => setDataDirectory('无法读取数据目录'))
  }, [])

  useEffect(
    () =>
      dataAPI.onBossApplicationStatus((event) => {
        setBossAssistantEvents((current) => ({ ...current, [event.applicationId]: event }))
        if (event.status === 'filled') {
          setWorkspace((current) =>
            current
              ? {
                  ...current,
                  applicationIntents: current.applicationIntents.map((item) =>
                    item.id === event.applicationId &&
                    ['intent', 'prepared', 'opened'].includes(item.status)
                      ? {
                          ...item,
                          status: 'filled',
                          filledAt: event.at,
                          updatedAt: event.at
                        }
                      : item
                  )
                }
              : current
          )
        }
        if (event.status === 'filled' || event.status === 'manual-required') {
          setToast(event.message)
        }
      }),
    []
  )

  useEffect(() => {
    const update = (): void => {
      const root = document.documentElement
      if (themeInitialized.current && root.dataset.theme !== resolvedTheme) {
        if (themeTransitionTimer.current !== null) {
          window.clearTimeout(themeTransitionTimer.current)
        }
        root.classList.add('theme-transitioning')
        themeTransitionTimer.current = window.setTimeout(() => {
          root.classList.remove('theme-transitioning')
          themeTransitionTimer.current = null
        }, 360)
      }
      root.dataset.theme = resolvedTheme
      themeInitialized.current = true
    }
    update()
  }, [resolvedTheme])

  useEffect(() => {
    let active = true
    dataAPI
      .load({
        companies: readSaved(companiesKey, starterCompanies),
        resume: readSaved(resumeKey, emptyResume)
      })
      .then((loaded) => {
        if (!active) return
        const sawNewClear = Boolean(
          loaded.clearedAt && localStorage.getItem(clearMarkerKey) !== loaded.clearedAt
        )
        if (sawNewClear) {
          localStorage.removeItem(resumeDraftKey)
          localStorage.setItem(clearMarkerKey, loaded.clearedAt!)
        }
        setWorkspace(loaded)
        setCompanies(loaded.companies)
        setResume({
          ...emptyResume,
          ...(sawNewClear ? loaded.resume : readSaved(resumeDraftKey, loaded.resume))
        })
        localStorage.removeItem(companiesKey)
        localStorage.removeItem(resumeKey)
        setDataReady(true)
      })
      .catch((error) => {
        if (!active) return
        const message = errorMessage(error)
        setInitializationError(message)
        setToast(`加载本地数据失败：${message}`)
      })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => localStorage.setItem(themeKey, JSON.stringify(theme)), [theme])
  useEffect(() => {
    if (dataReady) localStorage.setItem(resumeDraftKey, JSON.stringify(resume))
  }, [dataReady, resume])
  useEffect(() => localStorage.setItem(prefsKey, JSON.stringify(preferences)), [preferences])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(
    () => () => {
      if (jobDetailCloseTimer.current !== null) {
        window.clearTimeout(jobDetailCloseTimer.current)
      }
      if (themeTransitionTimer.current !== null) {
        window.clearTimeout(themeTransitionTimer.current)
      }
      document.documentElement.classList.remove('theme-transitioning')
    },
    []
  )

  useEffect(() => {
    if (!selectedJob) return
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeJobDetails()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [closeJobDetails, selectedJob])

  const industries = useMemo(
    () => [
      '全部行业',
      ...Array.from(new Set(companies.map((company) => company.industry).filter(Boolean)))
    ],
    [companies]
  )
  const visibleCompanies = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return companies.filter((company) => {
      const matchesIndustry = industryFilter === '全部行业' || company.industry === industryFilter
      const text =
        `${company.name} ${company.industry} ${company.city} ${company.jobs.map((job) => job.title).join(' ')}`.toLocaleLowerCase()
      return matchesIndustry && (!needle || text.includes(needle))
    })
  }, [companies, industryFilter, query])
  const jobCount = companies.reduce((total, company) => total + company.jobs.length, 0)
  const visibleApplications = useMemo(() => {
    const needle = applicationQuery.trim().toLocaleLowerCase()
    return (workspace?.applicationIntents ?? []).filter((item) => {
      const matchesStatus = applicationFilter === 'all' || item.status === applicationFilter
      const text = `${item.companyName} ${item.jobTitle} ${item.note ?? ''}`.toLocaleLowerCase()
      return matchesStatus && (!needle || text.includes(needle))
    })
  }, [applicationFilter, applicationQuery, workspace?.applicationIntents])

  const interviewJobOptions = useMemo(
    () =>
      (workspace?.companies ?? []).flatMap((company) =>
        company.jobs.map((job) => ({ company, job, key: `${company.id}:${job.id}` }))
      ),
    [workspace?.companies]
  )
  const interviewSelection =
    interviewJobOptions.find((option) => option.key === interviewJobKey) ?? null

  const saveCompanies = async (next: Company[]): Promise<void> => {
    const saved = await dataAPI.saveCompanies(next)
    setCompanies(saved.companies)
    setWorkspace(saved)
  }

  const searchJobsOnline = async (): Promise<void> => {
    if (!onlineKeyword.trim() || onlineSearchBusy) return
    setOnlineSearchBusy(true)
    setOnlineSearchError('')
    try {
      const result = await dataAPI.searchJobsOnline(onlineKeyword, onlineCity)
      setOnlineSearch(result)
    } catch (error) {
      setOnlineSearchError(errorMessage(error))
      setOnlineSearch(null)
    } finally {
      setOnlineSearchBusy(false)
    }
  }

  const saveResume = async (): Promise<void> => {
    try {
      const saved = await dataAPI.saveResume(resume)
      setWorkspace(saved)
      setSavedResume(true)
      setToast('简历资料已保存为新版本。')
    } catch (error) {
      setToast(`保存失败：${errorMessage(error)}`)
    }
  }

  const saveModelSettings = async (): Promise<void> => {
    setAISettingsBusy(true)
    try {
      const saved = await dataAPI.saveAISettings({
        baseUrl: aiSettings.baseUrl,
        model: aiSettings.model,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {})
      })
      setAISettings(saved)
      setApiKeyDraft('')
      setToast('模型配置已安全保存。')
    } catch (error) {
      setToast(`模型配置保存失败：${errorMessage(error)}`)
    } finally {
      setAISettingsBusy(false)
    }
  }

  const testModelConnection = async (): Promise<void> => {
    setAISettingsBusy(true)
    try {
      await dataAPI.testAIConnection({
        baseUrl: aiSettings.baseUrl,
        model: aiSettings.model,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {})
      })
      setToast('模型服务连接成功。')
    } catch (error) {
      setToast(`连接测试失败：${errorMessage(error)}`)
    } finally {
      setAISettingsBusy(false)
    }
  }

  const runAIAnalysis = async (): Promise<void> => {
    if (!selectedJob || aiAnalysisBusy) return
    setAIAnalysisBusy(true)
    setAIAnalysisError('')
    try {
      const result = await dataAPI.analyzeJob(
        selectedJob.company.id,
        selectedJob.job.id,
        resume,
        analysisSourceKey(selectedJob.job, resume)
      )
      setWorkspace(result.workspace)
      setToast('AI 岗位分析已完成并保存在本机。')
    } catch (error) {
      const message = errorMessage(error)
      setAIAnalysisError(message)
      if (message !== '分析已取消。') setToast(`AI 分析失败：${message}`)
    } finally {
      setAIAnalysisBusy(false)
    }
  }

  const resetInterview = (): void => {
    setInterviewSession(null)
    setInterviewQuestion('')
    setInterviewFeedback('')
    setInterviewAnswer('')
    setInterviewError('')
  }

  const startInterview = async (): Promise<void> => {
    if (!interviewSelection || interviewBusy) return
    setInterviewBusy(true)
    setInterviewError('')
    try {
      const result = await dataAPI.startInterview(
        interviewSelection.company.id,
        interviewSelection.job.id,
        interviewQuestionLimit
      )
      setWorkspace(result.workspace)
      setInterviewSession(result.session)
      setInterviewQuestion(result.question)
      setInterviewFeedback('')
      setInterviewAnswer('')
    } catch (error) {
      setInterviewError(errorMessage(error))
    } finally {
      setInterviewBusy(false)
    }
  }

  const submitInterviewAnswer = async (): Promise<void> => {
    if (!interviewSession || !interviewAnswer.trim() || interviewBusy) return
    setInterviewBusy(true)
    setInterviewError('')
    try {
      const result = await dataAPI.answerInterview(
        interviewSession.id,
        interviewQuestion,
        interviewAnswer.trim()
      )
      setWorkspace(result.workspace)
      setInterviewSession(result.session)
      setInterviewFeedback(result.feedback)
      setInterviewAnswer('')
      if (result.completed) setInterviewQuestion('')
      else setInterviewQuestion(result.nextQuestion ?? '')
    } catch (error) {
      setInterviewError(errorMessage(error))
    } finally {
      setInterviewBusy(false)
    }
  }

  const finishInterviewEarly = async (): Promise<void> => {
    if (!interviewSession || interviewBusy) return
    setInterviewBusy(true)
    setInterviewError('')
    try {
      const result = await dataAPI.finishInterview(interviewSession.id)
      setWorkspace(result.workspace)
      setInterviewSession(result.session)
      setInterviewQuestion('')
      setInterviewFeedback('')
    } catch (error) {
      setInterviewError(errorMessage(error))
    } finally {
      setInterviewBusy(false)
    }
  }

  const chooseDataDirectory = async (): Promise<void> => {
    try {
      const selected = await dataAPI.chooseDataDirectory()
      if (selected && selected !== dataDirectory) setDataDirectoryTarget(selected)
      else if (selected) setToast('所选目录已经是当前数据目录。')
    } catch (error) {
      setToast(`选择目录失败：${errorMessage(error)}`)
    }
  }

  const switchDataDirectory = async (): Promise<void> => {
    if (!dataDirectoryTarget || dataDirectoryBusy) return
    setDataDirectoryBusy(true)
    try {
      const switched = await dataAPI.switchDataDirectory(dataDirectoryTarget)
      setDataDirectory(switched.directory)
      setWorkspace(switched.workspace)
      setCompanies(switched.workspace.companies)
      setResume(switched.workspace.resume)
      setSavedResume(true)
      setDataDirectoryTarget('')
      setToast('数据目录已切换，原目录中的数据仍保留。')
    } catch (error) {
      setToast(`切换数据目录失败：${errorMessage(error)}`)
    } finally {
      setDataDirectoryBusy(false)
    }
  }

  const clearAllData = async (): Promise<void> => {
    if (clearDataConfirmation !== '清除' || clearDataBusy) return
    setClearDataBusy(true)
    try {
      const cleared = await dataAPI.clearAllData()
      setWorkspace(cleared)
      setCompanies([])
      setResume({ ...emptyResume })
      setReviewDrafts({})
      setReviewDocumentId('')
      setSavedResume(false)
      setAISettings(defaultAISettings)
      setApiKeyDraft('')
      setSelectedJob(null)
      setApplyJob(null)
      localStorage.removeItem(companiesKey)
      localStorage.removeItem(resumeKey)
      localStorage.removeItem(resumeDraftKey)
      localStorage.removeItem('job-agent.preview-workspace.v1')
      if (cleared.clearedAt) localStorage.setItem(clearMarkerKey, cleared.clearedAt)
      setClearDataConfirmation('')
      setClearDataOpen(false)
      setToast('本地业务数据与模型配置已清除。')
    } catch (error) {
      setToast(`清除失败，原数据已保留：${errorMessage(error)}`)
    } finally {
      setClearDataBusy(false)
    }
  }

  const startBossApplication = async (): Promise<void> => {
    if (!applyJob || !applicationPreparation || applicationBusy) return
    if (!preferences.saveHistory) {
      setToast('请先在设置中开启“保存单岗位投递记录”。')
      return
    }
    setApplicationBusy(true)
    try {
      const saved = await dataAPI.startBossApplication(
        applyJob.company.id,
        applyJob.job.id,
        applicationGreeting
      )
      setWorkspace(saved)
      setApplyJob(null)
      setToast('开场语已复制，已打开 BOSS 辅助窗口；请确认登录、岗位与最终发送内容。')
    } catch (error) {
      setToast(`打开 BOSS 直聘失败：${errorMessage(error)}`)
    } finally {
      setApplicationBusy(false)
    }
  }

  const updateApplication = async (
    intent: ApplicationIntent,
    update: { status?: ApplicationStatus; note?: string }
  ): Promise<void> => {
    if (applicationSavingId) return
    setApplicationSavingId(intent.id)
    try {
      setWorkspace(await dataAPI.updateApplication(intent.id, update))
      setToast('投递记录已更新。')
    } catch (error) {
      setToast(`更新投递记录失败：${errorMessage(error)}`)
    } finally {
      setApplicationSavingId('')
    }
  }

  const controlBossApplication = async (
    intent: ApplicationIntent,
    action: 'refill' | 'copy' | 'stop'
  ): Promise<void> => {
    try {
      const handled = await dataAPI.controlBossApplication(intent.id, action)
      if (!handled) {
        setToast(action === 'copy' ? '开场语已无法复制，请重新打开岗位。' : '辅助窗口当前未打开。')
        return
      }
      setToast(
        action === 'refill'
          ? '正在重新查找并填入沟通框。'
          : action === 'copy'
            ? '开场语已复制。'
            : '已停止本次 BOSS 辅助。'
      )
    } catch (error) {
      setToast(`操作失败：${errorMessage(error)}`)
    }
  }

  const updateCompany = async (): Promise<void> => {
    if (!editingCompany) return
    if (!editingCompany.name.trim()) {
      setToast('企业名称不能为空。')
      return
    }
    try {
      await saveCompanies(
        companies.map((item) => (item.id === editingCompany.id ? editingCompany : item))
      )
      setEditingCompany(null)
      setToast('企业信息已保存。')
    } catch (error) {
      setToast(`保存失败：${errorMessage(error)}`)
    }
  }

  const deleteCompany = async (company: Company): Promise<void> => {
    if (
      !window.confirm(
        `删除「${company.name}」及其 ${company.jobs.length} 个岗位？投递意向记录仍会保留。`
      )
    )
      return
    try {
      await saveCompanies(companies.filter((item) => item.id !== company.id))
      setToast('企业已删除。')
    } catch (error) {
      setToast(`删除失败：${errorMessage(error)}`)
    }
  }

  const updateJob = async (): Promise<void> => {
    if (!editingJob) return
    if (!editingJob.job.title.trim()) {
      setToast('岗位名称不能为空。')
      return
    }
    try {
      await saveCompanies(
        companies.map((item) =>
          item.id === editingJob.companyId
            ? {
                ...item,
                jobs: item.jobs.map((job) => (job.id === editingJob.job.id ? editingJob.job : job))
              }
            : item
        )
      )
      setEditingJob(null)
      setToast('岗位信息已保存。')
    } catch (error) {
      setToast(`保存失败：${errorMessage(error)}`)
    }
  }

  const deleteJob = async (company: Company, job: Job): Promise<void> => {
    if (!window.confirm(`删除「${company.name}」的「${job.title}」岗位？`)) return
    try {
      await saveCompanies(
        companies.map((item) =>
          item.id === company.id
            ? {
                ...item,
                jobs: item.jobs.filter((candidate) => candidate.id !== job.id)
              }
            : item
        )
      )
      setToast('岗位已删除。')
    } catch (error) {
      setToast(`删除失败：${errorMessage(error)}`)
    }
  }

  const importCompanies = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!dataReady) {
      setToast('本地数据仍在加载，请稍后重试。')
      return
    }
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]]
      if (!firstSheet) throw new Error('文件中没有可读取的工作表。')
      const rows = XLSX.utils.sheet_to_json<RawRow>(firstSheet, { defval: '' })
      const imported: Company[] = []
      let skipped = 0
      for (const row of rows) {
        const value = (aliases: string[]): string => {
          const entry = Object.entries(row).find(([key]) =>
            aliases.includes(key.replace(/[\s_-]/g, '').toLocaleLowerCase())
          )
          return entry ? String(entry[1] ?? '').trim() : ''
        }
        const name = value([
          '企业名称',
          '公司名称',
          '公司',
          '企业',
          'company',
          'companyname',
          'name'
        ])
        if (!name) {
          skipped += 1
          continue
        }
        const title = value(['岗位名称', '职位名称', '岗位', '职位', 'jobtitle', 'job', 'title'])
        const jd = value(['岗位描述', '职位描述', 'jd', 'description', 'jobdescription'])
        const applyUrl = value(['投递链接', '申请链接', '网申链接', 'applyurl', 'applylink'])
        const job: Job | null = title
          ? {
              id: makeId(),
              title,
              type: value(['岗位类型', '用工类型', 'jobtype', 'type']),
              salary: value(['薪资', '薪酬', 'salary']),
              jd,
              applyUrl
            }
          : null
        imported.push({
          id: makeId(),
          name,
          industry: value(['行业', '所属行业', 'industry']),
          city: value(['地点', '城市', '工作地点', 'city', 'location']),
          recruitmentUrl: value([
            '招聘链接',
            '官网链接',
            '企业招聘链接',
            'careersurl',
            'recruitmenturl',
            'url'
          ]),
          jobs: job ? [job] : []
        })
      }
      if (!imported.length) throw new Error('没有识别到企业名称。请检查表头或导入模板。')

      const merged = companies.map((company) => ({ ...company, jobs: [...company.jobs] }))
      let newCompanyCount = 0
      let newJobCount = 0
      for (const item of imported) {
        const existing = merged.find(
          (company) =>
            company.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase()
        )
        if (!existing) {
          merged.push(item)
          newCompanyCount += 1
          newJobCount += item.jobs.length
          continue
        }
        if (item.industry && !existing.industry) existing.industry = item.industry
        if (item.city && !existing.city) existing.city = item.city
        if (item.recruitmentUrl) existing.recruitmentUrl = item.recruitmentUrl
        for (const job of item.jobs) {
          const duplicate = existing.jobs.some((candidate) => candidate.title === job.title)
          if (!duplicate) {
            existing.jobs.push(job)
            newJobCount += 1
          }
        }
      }
      await saveCompanies(merged)
      navigateTo('companies')
      setToast(
        `导入完成：新增 ${newCompanyCount} 家企业、${newJobCount} 个岗位${skipped ? `，跳过 ${skipped} 行` : ''}`
      )
    } catch (error) {
      setToast(error instanceof Error ? error.message : '导入失败，请检查文件格式。')
    }
  }

  const updateResume = (key: keyof ResumeData, value: string): void => {
    setResume((current) => ({ ...current, [key]: value }))
    setSavedResume(false)
  }

  const openJobDetails = (selection: SelectedJob): void => {
    if (jobDetailCloseTimer.current !== null) {
      window.clearTimeout(jobDetailCloseTimer.current)
      jobDetailCloseTimer.current = null
    }
    setIsJobDetailClosing(false)
    setSelectedJob(selection)
  }

  return (
    <div className={`app-shell${preferences.pinSidebarOpen ? '' : ' sidebar-auto-collapse'}`}>
      <aside
        className={`sidebar${sidebarHovered ? ' is-hovered' : ''}`}
        onPointerEnter={() => setSidebarHovered(true)}
        onPointerLeave={() => setSidebarHovered(false)}
      >
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={17} strokeWidth={2.2} />
          </div>
          <div className="brand-copy">
            <strong>秋招投递助手</strong>
            <span>PERSONAL JOB SEARCH</span>
          </div>
        </div>

        <div className="nav-caption">工作台</div>
        <nav className="main-nav" aria-label="主导航">
          <NavButton
            active={page === 'companies'}
            icon={<Building2 size={17} />}
            label="企业浏览"
            onClick={() => navigateTo('companies')}
          />
          <NavButton
            active={page === 'resume-edit'}
            icon={<FilePenLine size={17} />}
            label="简历修改"
            onClick={() => navigateTo('resume-edit')}
          />
          <NavButton
            active={page === 'resume-upload'}
            icon={<FileUp size={17} />}
            label="简历上传"
            onClick={() => navigateTo('resume-upload')}
          />
          <NavButton
            active={page === 'applications'}
            icon={<ClipboardList size={17} />}
            label="投递记录"
            onClick={() => navigateTo('applications')}
          />
          <NavButton
            active={page === 'interview'}
            icon={<MessagesSquare size={17} />}
            label="模拟面试"
            onClick={() => navigateTo('interview')}
          />
        </nav>

        <div className="sidebar-bottom">
          <div className="local-note">
            <ShieldCheck size={15} />
            <span>个人数据保存在本机</span>
          </div>
          <div className="sidebar-settings-row">
            <NavButton
              active={page === 'settings'}
              icon={<Settings2 size={17} />}
              label="设置"
              onClick={() => navigateTo('settings')}
            />
            <button
              className="sidebar-mode-button"
              type="button"
              title={preferences.pinSidebarOpen ? '取消固定展开' : '固定侧栏展开'}
              aria-label={preferences.pinSidebarOpen ? '取消固定展开侧栏' : '固定展开侧栏'}
              aria-pressed={preferences.pinSidebarOpen}
              onClick={() =>
                setPreferences((current) => ({
                  ...current,
                  pinSidebarOpen: !current.pinSidebarOpen
                }))
              }
            >
              <Pin size={15} />
            </button>
          </div>
          <div
            className="sidebar-version"
            data-agent-status={agentStatus}
            title={`${agentStatusLabel} · ${agentStatusDescription}`}
            aria-label={`${agentStatusLabel} · 初步体验版 0.1`}
          >
            <span className="online-dot" aria-hidden="true" />
            <span className="sidebar-version-label">初步体验版</span>
            <span className="sidebar-version-number">0.1</span>
          </div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">
            <span>秋招投递助手</span>
            <span className="crumb-divider">/</span>
            <strong>{pageTitle(page)}</strong>
          </div>
          <div className="topbar-right">
            <span
              className="agent-state"
              data-agent-status={agentStatus}
              title={agentStatusDescription}
              role="status"
            >
              <span className="state-dot" aria-hidden="true" /> {agentStatusLabel}
            </span>
            <span className="topbar-divider" aria-hidden="true" />
            <div className="topbar-actions">
              <button
                className="icon-button"
                type="button"
                title={`当前：${resolvedTheme === 'dark' ? '夜间' : '日间'}${theme === 'system' ? '（跟随系统）' : ''} · 切换为${resolvedTheme === 'dark' ? '日间' : '夜间'}模式`}
                aria-label={`切换为${resolvedTheme === 'dark' ? '日间' : '夜间'}模式`}
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              >
                {resolvedTheme === 'dark' ? (
                  <Moon size={17} aria-hidden="true" />
                ) : (
                  <Sun size={17} aria-hidden="true" />
                )}
              </button>
              <button
                className="icon-button"
                title="帮助"
                aria-label="帮助"
                onClick={() => setToast('帮助与使用说明将在后续版本补充。')}
              >
                <CircleHelp size={17} />
              </button>
            </div>
          </div>
        </header>

        <div className="page-scroll" key={page}>
          {page === 'companies' && (
            <section className="content companies-page">
              <div className="page-heading">
                <div>
                  <div className="eyebrow">秋招工作台</div>
                  <h1>企业与岗位</h1>
                  <p>先了解岗位，再决定是否让 Agent 协助完成这一次申请。</p>
                </div>
                <button
                  className="button button-primary"
                  disabled={!dataReady}
                  onClick={() => fileInput.current?.click()}
                >
                  <Upload size={16} /> 导入企业
                </button>
                <input
                  ref={fileInput}
                  className="visually-hidden"
                  type="file"
                  accept=".xlsx,.xls,.csv,.tsv"
                  onChange={importCompanies}
                />
              </div>

              <div className="summary-strip">
                <div className="summary-item">
                  <span className="summary-icon icon-neutral">
                    <Building2 size={17} />
                  </span>
                  <span>
                    <strong>{companies.length}</strong>
                    <small>家企业</small>
                  </span>
                </div>
                <div className="summary-item">
                  <span className="summary-icon icon-accent">
                    <BriefcaseBusiness size={17} />
                  </span>
                  <span>
                    <strong>{jobCount}</strong>
                    <small>个岗位</small>
                  </span>
                </div>
                <div className="summary-note">
                  {companies.some((company) => company.id.startsWith('demo-')) && (
                    <span className="demo-label">含示例数据</span>
                  )}
                  <span>可导入 .xlsx、.xls、.csv 企业与岗位清单</span>
                </div>
              </div>

              <section className="online-search-panel" aria-labelledby="online-search-title">
                <div className="online-search-heading">
                  <div>
                    <div className="eyebrow">智联招聘公开职位</div>
                    <h2 id="online-search-title">在线查找岗位</h2>
                    <p>
                      搜索公开职位卡片并在这里预览要求摘要；打开链接前请自行核对发布时间和岗位信息。
                    </p>
                  </div>
                  {onlineSearch && (
                    <span className="online-search-time">
                      最近搜索 {new Date(onlineSearch.searchedAt).toLocaleTimeString('zh-CN')}
                    </span>
                  )}
                </div>
                <div className="online-search-form">
                  <label className="online-search-field online-search-field-keyword">
                    <span>岗位或关键词</span>
                    <div className="search-control">
                      <Search size={16} />
                      <input
                        value={onlineKeyword}
                        maxLength={80}
                        onChange={(event) => setOnlineKeyword(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void searchJobsOnline()
                        }}
                        placeholder={resume.targetRole || '例如：前端开发工程师'}
                        aria-label="在线搜索岗位或关键词"
                      />
                    </div>
                  </label>
                  <label className="online-search-field">
                    <span>城市（可选）</span>
                    <input
                      value={onlineCity}
                      maxLength={40}
                      onChange={(event) => setOnlineCity(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void searchJobsOnline()
                      }}
                      placeholder={resume.city || '例如：上海'}
                      aria-label="在线搜索城市"
                    />
                  </label>
                  <button
                    className="button button-primary online-search-button"
                    disabled={!onlineKeyword.trim() || onlineSearchBusy}
                    onClick={() => void searchJobsOnline()}
                  >
                    {onlineSearchBusy ? (
                      <LoaderCircle className="spin" size={15} />
                    ) : (
                      <Globe2 size={15} />
                    )}
                    {onlineSearchBusy ? '搜索中' : '在线搜索'}
                  </button>
                </div>
                {onlineSearchError && <div className="inline-error">{onlineSearchError}</div>}
                {onlineSearch && (
                  <div className="online-search-results">
                    <div className="online-search-result-summary">
                      <span>“{onlineSearch.query}”</span>
                      <span>找到 {onlineSearch.results.length} 条公开职位结果</span>
                    </div>
                    {onlineSearch.results.length ? (
                      <div className="online-search-result-list">
                        {onlineSearch.results.map((result) => (
                          <article className="online-search-result" key={result.id}>
                            <div>
                              <span>{result.source}</span>
                              <h3>{result.title}</h3>
                              {result.summary && <p>{result.summary}</p>}
                            </div>
                            <a
                              className="button button-subtle"
                              href={result.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              打开链接 <ArrowUpRight size={14} />
                            </a>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <p className="online-search-empty">
                        未找到公开职位结果，请更换关键词或城市后重试。
                      </p>
                    )}
                  </div>
                )}
              </section>

              <div className="list-toolbar">
                <div className="search-control">
                  <Search size={16} />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索企业、岗位或城市"
                    aria-label="搜索企业、岗位或城市"
                  />
                </div>
                <IndustryFilter
                  value={industryFilter}
                  onChange={setIndustryFilter}
                  options={industries.map((industry) => ({
                    value: industry,
                    count:
                      industry === '全部行业'
                        ? companies.length
                        : companies.filter((company) => company.industry === industry).length
                  }))}
                />
                <span className="result-count">显示 {visibleCompanies.length} 家</span>
              </div>

              <div className="company-list">
                {visibleCompanies.length ? (
                  visibleCompanies.map((company) => (
                    <article className="company-row" key={company.id}>
                      <div className="company-main">
                        <div className="company-avatar">{company.name.slice(0, 1)}</div>
                        <div className="company-identity">
                          <div className="company-name-line">
                            <h2>{company.name}</h2>
                            <span className="industry-tag">{company.industry || '行业未填写'}</span>
                          </div>
                          <div className="company-meta">
                            <span>
                              <MapPin size={13} />
                              {company.city || '地点未填写'}
                            </span>
                            {company.recruitmentUrl ? (
                              <a href={company.recruitmentUrl} target="_blank" rel="noreferrer">
                                <Link2 size={13} />
                                招聘主页
                                <ArrowUpRight size={12} />
                              </a>
                            ) : (
                              <span className="muted-meta">
                                <Link2 size={13} />
                                未添加招聘链接
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="job-total">{company.jobs.length} 个岗位</span>
                        <div className="manage-actions">
                          <button
                            className="icon-button"
                            title="编辑企业"
                            aria-label={`编辑${company.name}`}
                            onClick={() => setEditingCompany({ ...company })}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            className="icon-button"
                            title="删除企业"
                            aria-label={`删除${company.name}`}
                            onClick={() => void deleteCompany(company)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                      {company.jobs.length ? (
                        <div className="job-list">
                          {company.jobs.map((job) => (
                            <div className="job-row" key={job.id}>
                              <div className="job-info">
                                <strong>{job.title}</strong>
                                <div className="job-meta">
                                  <span>{job.type || '岗位类型未填写'}</span>
                                  {job.salary && (
                                    <>
                                      <i /> <span>{job.salary}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <div className="job-actions">
                                <button
                                  className="icon-button"
                                  title="编辑岗位"
                                  aria-label={`编辑${job.title}`}
                                  onClick={() =>
                                    setEditingJob({ companyId: company.id, job: { ...job } })
                                  }
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  className="icon-button"
                                  title="删除岗位"
                                  aria-label={`删除${job.title}`}
                                  onClick={() => void deleteJob(company, job)}
                                >
                                  <Trash2 size={14} />
                                </button>
                                <button
                                  className="button button-subtle"
                                  onClick={() => openJobDetails({ company, job })}
                                >
                                  查看 JD
                                </button>
                                <button
                                  className="button button-apply"
                                  onClick={() => openApplicationPreparation({ company, job })}
                                >
                                  <ArrowUpRight size={15} />
                                  投递
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="no-jobs">
                          这家企业暂未添加岗位信息。导入包含岗位名称的表格后会显示在这里。
                        </div>
                      )}
                    </article>
                  ))
                ) : (
                  <div className="empty-state">
                    <Search size={20} />
                    <strong>没有找到匹配企业</strong>
                    <span>试试调整搜索内容或行业筛选。</span>
                  </div>
                )}
              </div>
              <div className="page-footnote">
                <ShieldCheck size={14} /> 投递由你逐个岗位发起；本版本不会批量申请或代替你提交表单。
              </div>
            </section>
          )}

          {page === 'resume-edit' && (
            <section className="content narrow-content">
              <div className="page-heading">
                <div>
                  <div className="eyebrow">个人资料</div>
                  <h1>简历修改</h1>
                  <p>整理基础信息和经历，后续可用于岗位匹配与定制建议。</p>
                </div>
                <button
                  className="button button-primary"
                  disabled={!dataReady}
                  onClick={() => void saveResume()}
                >
                  <Check size={16} /> 保存修改
                </button>
              </div>
              <div className="form-section">
                <div className="section-title">
                  <div>
                    <h2>基本信息</h2>
                    <p>仅在本机保存，当前版本不上传至云端。</p>
                  </div>
                  <span className="local-badge">
                    <ShieldCheck size={14} />
                    本地保存
                  </span>
                </div>
                <div className="form-grid">
                  <TextField
                    label="姓名"
                    value={resume.name}
                    onChange={(value) => updateResume('name', value)}
                    placeholder="填写姓名"
                  />
                  <TextField
                    label="意向岗位"
                    value={resume.targetRole}
                    onChange={(value) => updateResume('targetRole', value)}
                    placeholder="例如：前端开发工程师"
                  />
                  <TextField
                    label="意向城市"
                    value={resume.city}
                    onChange={(value) => updateResume('city', value)}
                    placeholder="例如：杭州、上海"
                  />
                  <TextField
                    label="联系电话"
                    value={resume.phone}
                    onChange={(value) => updateResume('phone', value)}
                    placeholder="填写联系电话"
                  />
                  <TextField
                    label="联系邮箱"
                    value={resume.email}
                    onChange={(value) => updateResume('email', value)}
                    placeholder="name@example.com"
                  />
                  <TextField
                    wide
                    label="个人简介"
                    value={resume.summary}
                    onChange={(value) => updateResume('summary', value)}
                    placeholder="用几句话概括你的方向、优势与求职目标"
                    multiline
                  />
                  <TextField
                    wide
                    label="教育经历"
                    value={resume.education}
                    onChange={(value) => updateResume('education', value)}
                    placeholder="填写学校、专业、学历和就读时间"
                    multiline
                  />
                  <TextField
                    wide
                    label="项目 / 实习经历"
                    value={resume.experience}
                    onChange={(value) => updateResume('experience', value)}
                    placeholder="描述你做了什么、解决了什么问题、取得了什么结果"
                    multiline
                    rows={6}
                  />
                  <TextField
                    wide
                    label="技能与工具"
                    value={resume.skills}
                    onChange={(value) => updateResume('skills', value)}
                    placeholder="例如：React、TypeScript、Git；请只填写真实掌握的技能"
                    multiline
                    rows={3}
                  />
                </div>
                <div className="form-bottom">
                  <span>
                    {savedResume ? '修改已保存' : '草稿自动暂存；保存后纳入本地备份和版本历史'}
                  </span>
                  <button
                    className="button button-primary"
                    disabled={!dataReady}
                    onClick={() => void saveResume()}
                  >
                    保存资料
                  </button>
                </div>
              </div>
              <div className="settings-section">
                <div className="section-title">
                  <div>
                    <h2>已保存版本</h2>
                    <p>选择一个版本可恢复到编辑表单；恢复后需再次保存。</p>
                  </div>
                </div>
                {workspace?.resumeVersions.length ? (
                  workspace.resumeVersions.map((version) => (
                    <div className="about-row" key={version.id}>
                      <span>
                        {new Date(version.createdAt).toLocaleString('zh-CN')} ·{' '}
                        {version.data.targetRole || '未填写意向岗位'}
                      </span>
                      <button
                        className="button button-subtle"
                        onClick={() => {
                          setResume({ ...emptyResume, ...version.data })
                          setSavedResume(false)
                          setToast('已载入历史版本，保存后才会写入当前资料。')
                        }}
                      >
                        载入
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="muted-meta">尚无已保存版本。</p>
                )}
              </div>
              <div className="info-callout">
                <Sparkles size={17} />
                <div>
                  <strong>Agent 会如何使用这些信息</strong>
                  <p>
                    后续接入后，Agent
                    可按岗位提取要求、指出经历差距并提供简历修改建议；不会自行编造经历或技能。
                  </p>
                </div>
              </div>
            </section>
          )}

          {page === 'resume-upload' && (
            <ResumeUpload
              workspace={workspace}
              resume={resume}
              busy={resumeBusy}
              setBusy={setResumeBusy}
              drafts={reviewDrafts}
              setDraft={(id, draft) => setReviewDrafts((current) => ({ ...current, [id]: draft }))}
              activeId={reviewDocumentId}
              setActiveId={setReviewDocumentId}
              onWorkspace={setWorkspace}
              onConfirmed={(saved) => {
                setWorkspace(saved)
                setResume(saved.resume)
                setSavedResume(true)
                setToast('校对结果已写入简历，并保存为新版本。')
              }}
            />
          )}

          {page === 'applications' && (
            <section className="content applications-page">
              <div className="page-heading">
                <div>
                  <div className="eyebrow">单岗位进度</div>
                  <h1>投递记录</h1>
                  <p>跟踪每次主动发起的申请；“已发送”及后续状态由你确认。</p>
                </div>
                <span className="application-total">
                  {workspace?.applicationIntents.length ?? 0} 条记录
                </span>
              </div>
              <div className="application-toolbar">
                <div className="search-control">
                  <Search size={16} />
                  <input
                    value={applicationQuery}
                    onChange={(event) => setApplicationQuery(event.target.value)}
                    placeholder="搜索企业、岗位或备注"
                    aria-label="搜索投递记录"
                  />
                </div>
                <label className="application-filter">
                  <span>状态</span>
                  <select
                    value={applicationFilter}
                    onChange={(event) =>
                      setApplicationFilter(event.target.value as ApplicationStatus | 'all')
                    }
                  >
                    <option value="all">全部状态</option>
                    {applicationStatusOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="application-records">
                {visibleApplications.length ? (
                  visibleApplications.map((intent) => {
                    const assistant =
                      bossAssistantEvents[intent.id] ??
                      (intent.assistantStatus
                        ? {
                            applicationId: intent.id,
                            status: intent.assistantStatus,
                            message: intent.assistantMessage ?? intent.assistantStatus,
                            at: intent.assistantUpdatedAt ?? intent.updatedAt
                          }
                        : undefined)
                    const resumeVersion = workspace?.resumeVersions.find(
                      (version) => version.id === intent.resumeVersionId
                    )
                    return (
                      <article className="application-record" key={intent.id}>
                        <div className="application-record-head">
                          <div>
                            <span className="application-platform">BOSS 直聘</span>
                            <h2>{intent.jobTitle}</h2>
                            <p>{intent.companyName}</p>
                          </div>
                          <label className="application-status-select">
                            <span>当前状态</span>
                            <select
                              value={intent.status}
                              disabled={applicationSavingId === intent.id}
                              onChange={(event) =>
                                void updateApplication(intent, {
                                  status: event.target.value as ApplicationStatus
                                })
                              }
                            >
                              {applicationStatusOptions.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="application-record-meta">
                          <span>创建于 {new Date(intent.createdAt).toLocaleString('zh-CN')}</span>
                          <span>更新于 {new Date(intent.updatedAt).toLocaleString('zh-CN')}</span>
                          <span>
                            简历版本：
                            {resumeVersion
                              ? new Date(resumeVersion.createdAt).toLocaleString('zh-CN')
                              : '未关联'}
                          </span>
                        </div>
                        {assistant && (
                          <div className={`assistant-status is-${assistant.status}`} role="status">
                            <span className="state-dot" aria-hidden="true" />
                            <strong>{assistant.message}</strong>
                            <time>{new Date(assistant.at).toLocaleTimeString('zh-CN')}</time>
                          </div>
                        )}
                        {intent.greeting && (
                          <details className="application-greeting-detail">
                            <summary>查看本次开场语</summary>
                            <p>{intent.greeting}</p>
                          </details>
                        )}
                        <label className="application-note">
                          <span>跟进备注</span>
                          <textarea
                            key={`${intent.id}-${intent.note ?? ''}`}
                            defaultValue={intent.note ?? ''}
                            rows={2}
                            maxLength={2000}
                            placeholder="记录回复、面试时间或后续事项"
                            onBlur={(event) => {
                              if (event.target.value.trim() !== (intent.note ?? ''))
                                void updateApplication(intent, { note: event.target.value })
                            }}
                          />
                        </label>
                        <div className="application-record-actions">
                          <button
                            className="button button-subtle"
                            disabled={!intent.greeting}
                            onClick={() => void controlBossApplication(intent, 'copy')}
                          >
                            <ClipboardCopy size={14} /> 复制开场语
                          </button>
                          <button
                            className="button button-subtle"
                            onClick={() => void controlBossApplication(intent, 'refill')}
                          >
                            <RefreshCw size={14} /> 重新填入
                          </button>
                          <button
                            className="button button-subtle"
                            onClick={() => void controlBossApplication(intent, 'stop')}
                          >
                            <Square size={13} /> 停止辅助
                          </button>
                        </div>
                      </article>
                    )
                  })
                ) : (
                  <div className="application-empty">
                    <ClipboardList size={28} />
                    <strong>没有符合条件的投递记录</strong>
                    <span>从企业浏览中打开一个岗位并主动点击“投递此岗位”。</span>
                  </div>
                )}
              </div>
            </section>
          )}

          {page === 'interview' && (
            <section className="content interview-page">
              <div className="page-heading">
                <div>
                  <div className="eyebrow">求职训练 · 工作台</div>
                  <h1>模拟面试</h1>
                  <p>选择岗位，Agent 依据你已保存的简历与该岗位 JD 逐题提问并给出有依据的反馈。</p>
                </div>
              </div>

              {interviewSession ? (
                <div className="interview-live">
                  {interviewSession.status === 'active' ? (
                    <>
                      <div className="interview-head">
                        <div>
                          <span className="interview-platform">
                            模拟面试 · {interviewSession.model}
                          </span>
                          <h2>{interviewSession.jobTitle}</h2>
                          <p>
                            {interviewSession.companyName} · 第{' '}
                            {interviewSession.exchanges.length + 1} /{' '}
                            {interviewSession.questionLimit} 题
                          </p>
                        </div>
                        <button
                          className="button button-secondary"
                          disabled={interviewBusy}
                          onClick={() => void finishInterviewEarly()}
                        >
                          <Square size={13} /> 结束面试
                        </button>
                      </div>

                      <div className="interview-question">
                        <span className="interview-role">面试官提问</span>
                        <p>{interviewQuestion}</p>
                      </div>

                      {interviewFeedback && (
                        <div className="interview-feedback">
                          <span className="interview-role">上一题反馈</span>
                          <p>{interviewFeedback}</p>
                        </div>
                      )}

                      <label className="interview-answer">
                        <span>你的回答</span>
                        <textarea
                          value={interviewAnswer}
                          rows={4}
                          maxLength={8000}
                          placeholder="结合简历中的真实经历作答"
                          onChange={(event) => setInterviewAnswer(event.target.value)}
                          onKeyDown={(event) => {
                            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter')
                              void submitInterviewAnswer()
                          }}
                        />
                      </label>

                      {interviewError && <div className="inline-error">{interviewError}</div>}

                      <div className="interview-actions">
                        {interviewBusy && (
                          <button
                            className="button button-secondary"
                            onClick={() => void dataAPI.cancelInterview()}
                          >
                            <LoaderCircle className="spin" size={14} /> 停止生成
                          </button>
                        )}
                        <button
                          className="button button-primary"
                          disabled={interviewBusy || !interviewAnswer.trim()}
                          onClick={() => void submitInterviewAnswer()}
                        >
                          {interviewBusy ? (
                            <LoaderCircle className="spin" size={14} />
                          ) : (
                            <Sparkles size={14} />
                          )}
                          {interviewBusy ? '生成中' : '提交回答'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="interview-done">
                      <span className="interview-role">
                        {interviewSession.status === 'completed' ? '面试总结' : '面试已结束'}
                      </span>
                      {interviewSession.status === 'completed' ? (
                        <p className="interview-summary">
                          {interviewSession.summary || '本次面试未生成总结。'}
                        </p>
                      ) : (
                        <p>本次面试没有产生问答记录，已作为中止会话保存。</p>
                      )}
                      <div className="interview-history">
                        {interviewSession.exchanges.map((exchange, index) => (
                          <details className="interview-qa" key={exchange.id}>
                            <summary>
                              第 {index + 1} 题：{exchange.question}
                            </summary>
                            <p className="interview-qa-answer">
                              <strong>你的回答：</strong>
                              {exchange.answer}
                            </p>
                            {exchange.feedback && (
                              <p className="interview-qa-feedback">
                                <strong>反馈：</strong>
                                {exchange.feedback}
                              </p>
                            )}
                          </details>
                        ))}
                      </div>
                      <div className="interview-actions">
                        <button className="button button-primary" onClick={resetInterview}>
                          返回并开始新面试
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="settings-section interview-setup">
                    <div className="section-title">
                      <div>
                        <h2>开始一场面试</h2>
                        <p>Agent 会基于你已保存的简历和所选岗位 JD 提问，不编造经历。</p>
                      </div>
                    </div>
                    <div className="interview-setup-grid">
                      <label className="form-field field-wide">
                        <span>选择岗位</span>
                        <select
                          value={interviewJobKey}
                          onChange={(event) => setInterviewJobKey(event.target.value)}
                        >
                          <option value="">请选择一个有 JD 的岗位</option>
                          {interviewJobOptions.map((option) => (
                            <option
                              key={option.key}
                              value={option.key}
                              disabled={!option.job.jd.trim()}
                            >
                              {option.company.name} · {option.job.title}
                              {option.job.jd.trim() ? '' : '（无 JD）'}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="form-field">
                        <span>问题数量（1–10）</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={interviewQuestionLimit}
                          onChange={(event) =>
                            setInterviewQuestionLimit(
                              Math.min(10, Math.max(1, Number(event.target.value) || 5))
                            )
                          }
                        />
                      </label>
                    </div>
                    {!aiSettings.hasApiKey && (
                      <div className="inline-error">
                        尚未配置 AI 模型。请先到「设置 → AI 模型」保存服务地址与 API Key。
                      </div>
                    )}
                    {interviewError && <div className="inline-error">{interviewError}</div>}
                    <div className="interview-setup-actions">
                      <button
                        className="button button-primary"
                        disabled={
                          !interviewSelection ||
                          !interviewSelection.job.jd.trim() ||
                          !aiSettings.hasApiKey ||
                          interviewBusy ||
                          !dataReady
                        }
                        onClick={() => void startInterview()}
                      >
                        <MessagesSquare size={14} /> 开始面试
                      </button>
                      <small>
                        <ShieldCheck size={13} /> 将发送岗位 JD
                        与去除姓名、电话、邮箱后的简历内容，调用可能产生模型费用。
                      </small>
                    </div>
                  </div>

                  <div className="settings-section">
                    <div className="section-title">
                      <div>
                        <h2>历史面试记录</h2>
                        <p>已保存的模拟面试会话，按时间倒序。</p>
                      </div>
                    </div>
                    {workspace?.interviewSessions.length ? (
                      <div className="interview-history">
                        {workspace.interviewSessions.map((session) => (
                          <details className="interview-qa" key={session.id}>
                            <summary>
                              <span className="interview-history-title">
                                {session.jobTitle} · {session.companyName}
                              </span>
                              <span className={`interview-status is-${session.status}`}>
                                {session.status === 'completed'
                                  ? '已完成'
                                  : session.status === 'aborted'
                                    ? '已中止'
                                    : '进行中'}
                              </span>
                              <time>{new Date(session.createdAt).toLocaleString('zh-CN')}</time>
                            </summary>
                            {session.summary && (
                              <p className="interview-summary">{session.summary}</p>
                            )}
                            {session.exchanges.map((exchange, index) => (
                              <div className="interview-history-item" key={exchange.id}>
                                <strong>
                                  第 {index + 1} 题：{exchange.question}
                                </strong>
                                <p>{exchange.answer}</p>
                                {exchange.feedback && <small>{exchange.feedback}</small>}
                              </div>
                            ))}
                          </details>
                        ))}
                      </div>
                    ) : (
                      <p className="muted-meta">还没有面试记录。开始一场面试后会保存在这里。</p>
                    )}
                  </div>
                </>
              )}
            </section>
          )}

          {page === 'settings' && (
            <section className="content narrow-content settings-page">
              <div className="page-heading">
                <div>
                  <div className="eyebrow">偏好与隐私</div>
                  <h1>设置</h1>
                  <p>调整界面外观和个人数据处理偏好。</p>
                </div>
              </div>
              <div className="settings-section">
                <div className="section-title">
                  <div>
                    <h2>AI 模型</h2>
                    <p>配置 OpenAI Responses API 或兼容服务，用于你主动触发的单岗位分析。</p>
                  </div>
                  <span className={`connection-badge${aiSettings.hasApiKey ? ' is-ready' : ''}`}>
                    <span />
                    {aiSettings.hasApiKey ? '凭据已保存' : '尚未配置'}
                  </span>
                </div>
                <div className="model-settings-grid">
                  <label className="form-field field-wide">
                    <span>服务地址</span>
                    <input
                      value={aiSettings.baseUrl}
                      onChange={(event) =>
                        setAISettings((current) => ({
                          ...current,
                          baseUrl: event.target.value
                        }))
                      }
                      placeholder="https://api.openai.com/v1"
                      spellCheck={false}
                    />
                  </label>
                  <label className="form-field">
                    <span>模型名称</span>
                    <input
                      value={aiSettings.model}
                      onChange={(event) =>
                        setAISettings((current) => ({ ...current, model: event.target.value }))
                      }
                      placeholder="gpt-5-mini"
                      spellCheck={false}
                    />
                  </label>
                  <label className="form-field">
                    <span>API Key</span>
                    <div className="secret-input">
                      <KeyRound size={14} />
                      <input
                        type="password"
                        value={apiKeyDraft}
                        onChange={(event) => setApiKeyDraft(event.target.value)}
                        placeholder={
                          aiSettings.hasApiKey ? '已加密保存；留空表示不更改' : '输入 API Key'
                        }
                        autoComplete="new-password"
                        spellCheck={false}
                      />
                    </div>
                  </label>
                </div>
                <div className="model-settings-note">
                  <ShieldCheck size={14} />
                  <span>
                    Key 由 Windows 系统加密后保存在本机，不写入备份或
                    Git。连接测试只读取模型列表，不发送简历。
                  </span>
                </div>
                <div className="data-actions model-settings-actions">
                  <button
                    className="button button-secondary"
                    disabled={aiSettingsBusy}
                    onClick={() => void testModelConnection()}
                  >
                    {aiSettingsBusy && <LoaderCircle className="spin" size={14} />}
                    测试连接
                  </button>
                  <button
                    className="button button-primary"
                    disabled={aiSettingsBusy}
                    onClick={() => void saveModelSettings()}
                  >
                    保存模型配置
                  </button>
                </div>
              </div>
              <div className="settings-section">
                <div className="section-title">
                  <div>
                    <h2>外观</h2>
                    <p>选择应用的颜色主题。</p>
                  </div>
                </div>
                <div className="theme-options">
                  <ThemeOption
                    active={theme === 'light'}
                    icon={<Sun size={17} />}
                    label="日间"
                    onClick={() => setTheme('light')}
                  />
                  <ThemeOption
                    active={theme === 'dark'}
                    icon={<Moon size={17} />}
                    label="夜间"
                    onClick={() => setTheme('dark')}
                  />
                  <ThemeOption
                    active={theme === 'system'}
                    icon={<Settings2 size={17} />}
                    label="跟随系统"
                    onClick={() => setTheme('system')}
                  />
                </div>
              </div>
              <div className="settings-section">
                <div className="section-title">
                  <div>
                    <h2>隐私与 Agent 行为</h2>
                    <p>控制 AI 分析和单岗位网申辅助的本地记录方式。</p>
                  </div>
                </div>
                <PreferenceRow
                  title="数据默认保存在本机"
                  description="企业与简历默认仅本机保存；AI 分析仅在你逐次确认后发送必要字段。"
                  checked={preferences.localOnly}
                  onChange={(checked) =>
                    setPreferences((current) => ({ ...current, localOnly: checked }))
                  }
                />
                <PreferenceRow
                  title="敏感或不确定字段交由我处理"
                  description="后续网申遇到隐私字段、验证码或不确定答案时暂停自动填写。"
                  checked={preferences.protectSensitiveFields}
                  onChange={(checked) =>
                    setPreferences((current) => ({ ...current, protectSensitiveFields: checked }))
                  }
                />
                <PreferenceRow
                  title="保存单岗位投递记录"
                  description="只记录你明确点击投递的岗位，不支持批量申请。"
                  checked={preferences.saveHistory}
                  onChange={(checked) =>
                    setPreferences((current) => ({ ...current, saveHistory: checked }))
                  }
                />
              </div>
              <div className="settings-section settings-about">
                <div className="section-title">
                  <div>
                    <h2>应用信息</h2>
                    <p>秋招投递助手 · Windows 桌面应用</p>
                  </div>
                  <span className="version-tag">初步体验版 0.1</span>
                </div>
                <div className="about-row">
                  <span>本地数据范围</span>
                  <strong>此设备上的应用存储</strong>
                </div>
                <div className="about-row">
                  <span>自动网申</span>
                  <strong>BOSS 直聘 · 单岗位受控辅助</strong>
                </div>
              </div>
              <div className="settings-section">
                <div className="section-title">
                  <div>
                    <h2>本地数据</h2>
                    <p>
                      备份包含企业岗位、简历资料与历史版本、简历原文件及校对记录、投递意向，请妥善保管。
                    </p>
                  </div>
                </div>
                <div className="data-actions">
                  <button
                    className="button button-secondary"
                    disabled={!dataReady || resumeBusy}
                    onClick={async () => {
                      try {
                        if (await dataAPI.backup()) setToast('本地数据已备份。')
                      } catch (error) {
                        setToast(`备份失败：${errorMessage(error)}`)
                      }
                    }}
                  >
                    <Download size={15} /> 导出备份
                  </button>
                  <button
                    className="button button-secondary"
                    disabled={!dataReady || resumeBusy}
                    onClick={async () => {
                      if (
                        !window.confirm(
                          '恢复会覆盖当前企业、简历与投递意向数据。请先导出备份。确定继续？'
                        )
                      )
                        return
                      try {
                        const restored = await dataAPI.restore()
                        if (!restored) return
                        setWorkspace(restored)
                        setCompanies(restored.companies)
                        setResume(restored.resume)
                        setReviewDrafts({})
                        setReviewDocumentId('')
                        setDataReady(true)
                        setSavedResume(true)
                        setToast('数据已恢复。')
                      } catch (error) {
                        setToast(`恢复失败：${errorMessage(error)}`)
                      }
                    }}
                  >
                    <Upload size={15} /> 从备份恢复
                  </button>
                </div>
                <div className="data-location-row">
                  <div>
                    <strong>实际数据目录</strong>
                    <span>{dataDirectory}</span>
                  </div>
                  <button
                    className="button button-secondary"
                    disabled={dataDirectory === '读取中…'}
                    onClick={async () => {
                      try {
                        await dataAPI.openDataDirectory()
                      } catch (error) {
                        setToast(`打开失败：${errorMessage(error)}`)
                      }
                    }}
                  >
                    <FolderOpen size={14} /> 打开目录
                  </button>
                </div>
                <div className="data-location-actions">
                  <p>可迁移到任意可写文件夹，例如项目目录。切换时会复制当前数据，原目录会保留。</p>
                  <button
                    className="button button-secondary"
                    disabled={!dataReady || dataDirectoryBusy || resumeBusy}
                    onClick={() => void chooseDataDirectory()}
                  >
                    <FolderOpen size={14} /> 更改数据位置
                  </button>
                </div>
                <div className="data-clear-row">
                  <div>
                    <strong>清除本地业务数据</strong>
                    <p>删除企业岗位、简历、投递记录和模型配置；主题与侧栏偏好保留。</p>
                  </div>
                  <button
                    className="button button-danger"
                    disabled={!dataReady || clearDataBusy || resumeBusy || aiAnalysisBusy}
                    onClick={() => {
                      setClearDataConfirmation('')
                      setClearDataOpen(true)
                    }}
                  >
                    <Trash2 size={14} /> 清除数据
                  </button>
                </div>
              </div>
              <div className="settings-help">
                <CircleHelp size={16} />
                <span>
                  企业 Excel
                  导入支持公司名称、行业、城市、招聘链接、岗位名称、岗位类型、薪资、岗位描述和投递链接等列。
                </span>
              </div>
            </section>
          )}
        </div>
      </main>

      {selectedJob && (
        <>
          <button
            className={`drawer-backdrop${isJobDetailClosing ? ' is-closing' : ''}`}
            aria-label="关闭岗位详情"
            onClick={() => closeJobDetails()}
          />
          <section
            className={`detail-modal${isJobDetailClosing ? ' is-closing' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label="岗位详情"
          >
            <div className="drawer-header">
              <div>
                <span className="eyebrow">岗位详情</span>
                <h2>{selectedJob.job.title}</h2>
              </div>
              <button
                className="icon-button"
                title="关闭"
                aria-label="关闭"
                onClick={() => closeJobDetails()}
              >
                <X size={18} />
              </button>
            </div>
            <div className="drawer-scroll">
              <div className="drawer-facts">
                <span>{selectedJob.job.type || '岗位类型未填写'}</span>
                {selectedJob.job.salary && <span>{selectedJob.job.salary}</span>}
              </div>
              <section className="drawer-section">
                <h3>职位描述</h3>
                <p className="jd-copy">
                  {selectedJob.job.jd || '这条岗位记录暂未填写 JD。你可以通过 Excel 导入岗位描述。'}
                </p>
              </section>
              <section className="drawer-section agent-preview">
                <div className="agent-preview-heading">
                  <span className="agent-icon">
                    <Sparkles size={15} />
                  </span>
                  <h3>Agent 岗位分析</h3>
                </div>
                <div className="analysis-label">
                  <span>本地规则分析</span>
                  <small>不上传简历 · 不生成虚构分数</small>
                </div>
                <p>{jobAnalysis?.summary}</p>
                {jobAnalysis?.status === 'ready' && (
                  <>
                    <div className="analysis-columns">
                      <div>
                        <h4>
                          <CheckCircle2 size={14} /> 已找到依据
                        </h4>
                        {jobAnalysis.matched.length ? (
                          jobAnalysis.matched.map((item) => (
                            <div className="analysis-item" key={item.term}>
                              <strong>{item.term}</strong>
                              <span>{item.evidence}</span>
                            </div>
                          ))
                        ) : (
                          <span className="analysis-empty">暂未找到对应文字依据</span>
                        )}
                      </div>
                      <div>
                        <h4>
                          <AlertCircle size={14} /> 待核对要求
                        </h4>
                        {jobAnalysis.missing.length ? (
                          jobAnalysis.missing.map((item) => (
                            <div className="analysis-item" key={item.term}>
                              <strong>{item.term}</strong>
                              <span>{item.evidence}</span>
                            </div>
                          ))
                        ) : (
                          <span className="analysis-empty">未发现已识别的缺口</span>
                        )}
                      </div>
                    </div>
                    <div className="analysis-suggestions">
                      <strong>下一步建议</strong>
                      {jobAnalysis.suggestions.slice(0, 3).map((suggestion) => (
                        <span key={suggestion}>{suggestion}</span>
                      ))}
                    </div>
                  </>
                )}
                {jobAnalysis?.status !== 'ready' && (
                  <div className="analysis-suggestions">
                    {jobAnalysis?.suggestions.map((suggestion) => (
                      <span key={suggestion}>{suggestion}</span>
                    ))}
                  </div>
                )}
                <button
                  className="text-action"
                  onClick={() => {
                    closeJobDetails(() => navigateTo('resume-edit'))
                  }}
                >
                  完善简历资料 <ArrowUpRight size={14} />
                </button>
              </section>
              <section className="drawer-section ai-deep-analysis">
                <div className="agent-preview-heading">
                  <span className="agent-icon">
                    <Sparkles size={15} />
                  </span>
                  <div>
                    <h3>AI 深度分析</h3>
                    <small>由你主动触发 · 姓名、电话和邮箱不会发送</small>
                  </div>
                </div>
                {savedAIAnalysis ? (
                  <>
                    <div className="ai-analysis-meta">
                      <span>{savedAIAnalysis.model}</span>
                      <span>
                        {new Date(savedAIAnalysis.createdAt).toLocaleString('zh-CN', {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                      {aiAnalysisStale && <strong>简历或 JD 已变化，建议重新分析</strong>}
                    </div>
                    <p>{savedAIAnalysis.summary}</p>
                    {savedAIAnalysis.requirements.length > 0 && (
                      <div className="requirement-tags">
                        {savedAIAnalysis.requirements.map((requirement) => (
                          <span key={requirement}>{requirement}</span>
                        ))}
                      </div>
                    )}
                    <div className="analysis-columns">
                      <div>
                        <h4>
                          <CheckCircle2 size={14} /> 简历依据
                        </h4>
                        {savedAIAnalysis.matched.length ? (
                          savedAIAnalysis.matched.map((item) => (
                            <div
                              className="analysis-item"
                              key={`${item.requirement}-${item.evidence}`}
                            >
                              <strong>{item.requirement}</strong>
                              <span>{item.evidence}</span>
                            </div>
                          ))
                        ) : (
                          <span className="analysis-empty">暂未找到明确依据</span>
                        )}
                      </div>
                      <div>
                        <h4>
                          <AlertCircle size={14} /> 待核对
                        </h4>
                        {savedAIAnalysis.gaps.length ? (
                          savedAIAnalysis.gaps.map((item) => (
                            <div
                              className="analysis-item"
                              key={`${item.requirement}-${item.reason}`}
                            >
                              <strong>{item.requirement}</strong>
                              <span>{item.reason}</span>
                            </div>
                          ))
                        ) : (
                          <span className="analysis-empty">暂无待核对项</span>
                        )}
                      </div>
                    </div>
                    {savedAIAnalysis.suggestions.length > 0 && (
                      <div className="analysis-suggestions">
                        <strong>简历优化建议</strong>
                        {savedAIAnalysis.suggestions.map((suggestion) => (
                          <span key={suggestion}>{suggestion}</span>
                        ))}
                      </div>
                    )}
                    {savedAIHistory.length > 1 && (
                      <details className="ai-analysis-history">
                        <summary>查看本岗位历史分析（{savedAIHistory.length - 1}）</summary>
                        {savedAIHistory.slice(1).map((analysis) => (
                          <div className="ai-history-entry" key={analysis.id}>
                            <div>
                              <strong>{analysis.model}</strong>
                              <time>{new Date(analysis.createdAt).toLocaleString('zh-CN')}</time>
                            </div>
                            <p>{analysis.summary}</p>
                          </div>
                        ))}
                      </details>
                    )}
                  </>
                ) : (
                  <p>尚未运行 AI 分析。现有本地规则分析仍可继续使用且不会产生费用。</p>
                )}
                {aiAnalysisError && <div className="inline-error">{aiAnalysisError}</div>}
                <div className="ai-analysis-actions">
                  {aiAnalysisBusy ? (
                    <button
                      className="button button-secondary"
                      onClick={() => void dataAPI.cancelJobAnalysis()}
                    >
                      <LoaderCircle className="spin" size={14} /> 取消分析
                    </button>
                  ) : aiSettings.hasApiKey ? (
                    <button
                      className="button button-primary"
                      onClick={() => setAIConsentOpen(true)}
                    >
                      <Sparkles size={14} />
                      {savedAIAnalysis ? '重新分析' : '开始 AI 分析'}
                    </button>
                  ) : (
                    <button
                      className="button button-secondary"
                      onClick={() => closeJobDetails(() => navigateTo('settings'))}
                    >
                      <KeyRound size={14} /> 配置模型
                    </button>
                  )}
                  <small>将发送岗位 JD 与去除联系方式后的简历内容，调用可能产生模型费用。</small>
                </div>
              </section>
              <section className="drawer-section">
                <h3>投递准备</h3>
                <div className="check-row">
                  <span className="check-empty" />
                  简历资料已完善
                </div>
                <div className="check-row">
                  <span className="check-empty" />
                  已核对岗位描述
                </div>
              </section>
            </div>
            <div className="drawer-footer">
              <button className="button button-secondary" onClick={() => closeJobDetails()}>
                关闭
              </button>
              <button
                className="button button-apply"
                onClick={() => {
                  const selection = selectedJob
                  closeJobDetails(() => openApplicationPreparation(selection))
                }}
              >
                <ArrowUpRight size={15} />
                投递此岗位
              </button>
            </div>
          </section>
        </>
      )}

      {aiConsentOpen && selectedJob && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !aiAnalysisBusy) setAIConsentOpen(false)
          }}
        >
          <section
            className="apply-modal ai-consent-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-consent-title"
          >
            <button
              className="icon-button modal-close"
              title="关闭"
              aria-label="关闭 AI 分析确认"
              disabled={aiAnalysisBusy}
              onClick={() => setAIConsentOpen(false)}
            >
              <X size={18} />
            </button>
            <span className="modal-symbol">
              <ShieldCheck size={20} />
            </span>
            <div className="eyebrow">发送前确认</div>
            <h2 id="ai-consent-title">开始单岗位 AI 分析？</h2>
            <p>
              本次请求会将当前岗位 JD 和去除姓名、电话、邮箱后的简历内容发送至你配置的模型服务。
            </p>
            <div className="ai-consent-list">
              <div>
                <CheckCircle2 size={14} /> 岗位名称、类型和 JD
              </div>
              <div>
                <CheckCircle2 size={14} /> 意向岗位、城市、简介、教育、经历和技能
              </div>
              <div className="is-muted">
                <ShieldCheck size={14} /> 不发送姓名、电话、邮箱；分析结果只保存在本机
              </div>
            </div>
            <div className="modal-notice">
              <AlertCircle size={16} />
              <span>模型服务可能产生费用。分析不会自动修改简历，也不会自动投递。</span>
            </div>
            <div className="modal-actions">
              <button
                className="button button-secondary"
                disabled={aiAnalysisBusy}
                onClick={() => setAIConsentOpen(false)}
              >
                返回
              </button>
              <button
                className="button button-primary"
                disabled={aiAnalysisBusy}
                onClick={() => {
                  setAIConsentOpen(false)
                  void runAIAnalysis()
                }}
              >
                <Sparkles size={15} /> 开始分析
              </button>
            </div>
          </section>
        </div>
      )}

      {dataDirectoryTarget && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !dataDirectoryBusy)
              setDataDirectoryTarget('')
          }}
        >
          <section
            className="apply-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="data-directory-title"
          >
            <button
              className="icon-button modal-close"
              title="关闭"
              aria-label="关闭数据目录确认"
              disabled={dataDirectoryBusy}
              onClick={() => setDataDirectoryTarget('')}
            >
              <X size={18} />
            </button>
            <span className="modal-symbol">
              <FolderOpen size={20} />
            </span>
            <div className="eyebrow">迁移本地数据</div>
            <h2 id="data-directory-title">切换数据存放位置？</h2>
            <p>以下数据会复制到新位置，简历原文件与加密保存的模型配置也会一并迁移。</p>
            <div className="data-directory-preview">{dataDirectoryTarget}</div>
            <div className="modal-notice">
              <ShieldCheck size={16} />
              <span>
                当前数据目录会完整保留。若目标目录已有本应用数据，应用会先在目标目录内保存一份回滚副本。
              </span>
            </div>
            <div className="modal-actions">
              <button
                className="button button-secondary"
                disabled={dataDirectoryBusy}
                onClick={() => setDataDirectoryTarget('')}
              >
                取消
              </button>
              <button
                className="button button-primary"
                disabled={dataDirectoryBusy}
                onClick={() => void switchDataDirectory()}
              >
                {dataDirectoryBusy && <LoaderCircle className="spin" size={14} />}
                复制并切换
              </button>
            </div>
          </section>
        </div>
      )}

      {clearDataOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !clearDataBusy) setClearDataOpen(false)
          }}
        >
          <section
            className="apply-modal clear-data-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-data-title"
          >
            <button
              className="icon-button modal-close"
              title="关闭"
              aria-label="关闭清除数据确认"
              disabled={clearDataBusy}
              onClick={() => setClearDataOpen(false)}
            >
              <X size={18} />
            </button>
            <span className="modal-symbol is-danger">
              <Trash2 size={20} />
            </span>
            <div className="eyebrow">本机数据管理</div>
            <h2 id="clear-data-title">清除全部业务数据？</h2>
            <p>
              将删除当前数据目录中的企业岗位、简历资料与原文件、分析及投递记录、模型配置。其他文件、主题和侧栏偏好不会被删除。
            </p>
            <div className="modal-notice clear-data-notice">
              <AlertCircle size={16} />
              <span>此操作完成后无法撤销。建议先导出备份；执行异常时应用会尝试恢复原数据。</span>
            </div>
            <label className="clear-data-confirmation">
              <span>输入“清除”以继续</span>
              <input
                aria-label="输入清除以确认"
                autoComplete="off"
                value={clearDataConfirmation}
                onChange={(event) => setClearDataConfirmation(event.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button
                className="button button-secondary"
                disabled={clearDataBusy}
                onClick={() => setClearDataOpen(false)}
              >
                取消
              </button>
              <button
                className="button button-danger"
                disabled={clearDataBusy || clearDataConfirmation !== '清除'}
                onClick={() => void clearAllData()}
              >
                {clearDataBusy && <LoaderCircle className="spin" size={14} />}
                确认清除
              </button>
            </div>
          </section>
        </div>
      )}

      {applyJob && applicationPreparation && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !applicationBusy) setApplyJob(null)
          }}
        >
          <section
            className="apply-modal application-preparation-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="apply-title"
          >
            <button
              className="icon-button modal-close"
              title="关闭"
              aria-label="关闭"
              disabled={applicationBusy}
              onClick={() => setApplyJob(null)}
            >
              <X size={18} />
            </button>
            <span className="modal-symbol">
              <BriefcaseBusiness size={20} />
            </span>
            <div className="eyebrow">BOSS 直聘 · 单岗位辅助</div>
            <h2 id="apply-title">{applyJob.job.title}</h2>
            <p>{applyJob.company.name} · 在打开招聘页面前检查本地资料与沟通内容。</p>
            <div className="application-platform-row">
              <span className={applicationPreparation.isBossUrl ? 'is-ready' : 'is-error'}>
                {applicationPreparation.isBossUrl ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <AlertCircle size={14} />
                )}
                {applicationPreparation.isBossUrl
                  ? '已识别 BOSS 岗位链接'
                  : '缺少有效的 BOSS 岗位链接'}
              </span>
              <small>辅助填入但不发送，不绕过平台验证</small>
            </div>
            <div className="application-preparation-scroll">
              <section className="application-section">
                <div className="application-section-heading">
                  <strong>资料映射</strong>
                  <span>
                    {applicationPreparation.missingFields.length
                      ? `缺少 ${applicationPreparation.missingFields.length} 项`
                      : '资料完整'}
                  </span>
                </div>
                <div className="application-field-grid">
                  {applicationPreparation.fields.map((field) => (
                    <div key={field.label}>
                      <span>
                        {field.label}
                        {field.sensitive ? ' · 敏感' : ''}
                      </span>
                      <strong className={field.value === '未填写' ? 'is-missing' : ''}>
                        {field.value}
                      </strong>
                    </div>
                  ))}
                </div>
                {applicationPreparation.missingFields.length > 0 && (
                  <div className="application-warning">
                    <AlertCircle size={14} />
                    <span>
                      未填写：{applicationPreparation.missingFields.join('、')}。打开后请在 BOSS
                      个人资料中核对。
                    </span>
                  </div>
                )}
              </section>
              <section className="application-section">
                <label className="application-greeting">
                  <span>准备发送的开场语</span>
                  <textarea
                    aria-label="BOSS 开场语"
                    rows={4}
                    maxLength={1000}
                    value={applicationGreeting}
                    onChange={(event) => setApplicationGreeting(event.target.value)}
                  />
                  <small>点击继续后复制到剪贴板，并在找到沟通框时尝试填入；不会点击发送。</small>
                </label>
              </section>
            </div>
            <div className="modal-notice">
              <ShieldCheck size={16} />
              <span>
                应用只辅助打开当前岗位和填入开场语。登录、验证码、敏感问题和最终发送都由你处理。
              </span>
            </div>
            <label className="application-confirm">
              <input
                type="checkbox"
                checked={applicationConfirmed}
                onChange={(event) => setApplicationConfirmed(event.target.checked)}
              />
              <span>我已核对岗位、资料和开场语，同意打开这一条 BOSS 岗位。</span>
            </label>
            <div className="modal-actions">
              <button
                className="button button-secondary"
                disabled={applicationBusy}
                onClick={() => setApplyJob(null)}
              >
                取消
              </button>
              <button
                className="button button-primary"
                disabled={
                  applicationBusy ||
                  !applicationPreparation.isBossUrl ||
                  !applicationGreeting.trim() ||
                  !applicationConfirmed
                }
                onClick={() => void startBossApplication()}
              >
                {applicationBusy ? (
                  <LoaderCircle className="spin" size={14} />
                ) : (
                  <ClipboardCopy size={14} />
                )}
                复制开场语并打开 BOSS
              </button>
            </div>
          </section>
        </div>
      )}

      {editingCompany && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditingCompany(null)
          }}
        >
          <section className="edit-modal" role="dialog" aria-modal="true" aria-label="编辑企业">
            <div className="edit-modal-header">
              <h2>编辑企业</h2>
              <button
                className="icon-button"
                title="关闭"
                aria-label="关闭"
                onClick={() => setEditingCompany(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="form-grid">
              {(
                [
                  ['name', '企业名称'],
                  ['industry', '行业'],
                  ['city', '地点'],
                  ['recruitmentUrl', '招聘链接']
                ] as const
              ).map(([key, label]) => (
                <TextField
                  key={key}
                  wide={key === 'recruitmentUrl'}
                  label={label}
                  placeholder=""
                  value={editingCompany[key]}
                  onChange={(value) =>
                    setEditingCompany((current) => (current ? { ...current, [key]: value } : null))
                  }
                />
              ))}
            </div>
            <div className="edit-modal-footer">
              <button className="button button-secondary" onClick={() => setEditingCompany(null)}>
                取消
              </button>
              <button className="button button-primary" onClick={() => void updateCompany()}>
                保存
              </button>
            </div>
          </section>
        </div>
      )}

      {editingJob && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditingJob(null)
          }}
        >
          <section className="edit-modal" role="dialog" aria-modal="true" aria-label="编辑岗位">
            <div className="edit-modal-header">
              <h2>编辑岗位</h2>
              <button
                className="icon-button"
                title="关闭"
                aria-label="关闭"
                onClick={() => setEditingJob(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="form-grid">
              {(
                [
                  ['title', '岗位名称'],
                  ['type', '岗位类型'],
                  ['salary', '薪资'],
                  ['applyUrl', '投递链接'],
                  ['jd', '岗位描述']
                ] as const
              ).map(([key, label]) => (
                <TextField
                  key={key}
                  wide={key === 'jd' || key === 'applyUrl'}
                  multiline={key === 'jd'}
                  label={label}
                  placeholder=""
                  value={editingJob.job[key]}
                  onChange={(value) =>
                    setEditingJob((current) =>
                      current ? { ...current, job: { ...current.job, [key]: value } } : null
                    )
                  }
                />
              ))}
            </div>
            <div className="edit-modal-footer">
              <button className="button button-secondary" onClick={() => setEditingJob(null)}>
                取消
              </button>
              <button className="button button-primary" onClick={() => void updateJob()}>
                保存
              </button>
            </div>
          </section>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          <span className="toast-mark">
            <Check size={14} />
          </span>
          {toast}
          <button className="toast-close" aria-label="关闭提示" onClick={() => setToast('')}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  )
}

function pageTitle(page: Page): string {
  return {
    companies: '企业浏览',
    'resume-edit': '简历修改',
    'resume-upload': '简历上传',
    applications: '投递记录',
    interview: '模拟面试',
    settings: '设置'
  }[page]
}

function NavButton({
  active,
  icon,
  label,
  onClick
}: {
  active: boolean
  icon: ReactNode
  label: string
  onClick: () => void
}): ReactNode {
  return (
    <button
      className={`nav-button${active ? ' active' : ''}`}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      title={label}
    >
      {icon}
      <span>{label}</span>
      {active && <span className="nav-indicator" />}
    </button>
  )
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  wide,
  multiline,
  rows = 4
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder: string
  wide?: boolean
  multiline?: boolean
  rows?: number
}): ReactNode {
  return (
    <label className={`form-field${wide ? ' field-wide' : ''}`}>
      <span>{label}</span>
      {multiline ? (
        <textarea
          spellCheck
          value={value}
          rows={rows}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
        />
      ) : (
        <input
          spellCheck
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
        />
      )}
    </label>
  )
}

function ThemeOption({
  active,
  icon,
  label,
  onClick
}: {
  active: boolean
  icon: ReactNode
  label: string
  onClick: () => void
}): ReactNode {
  return (
    <button
      className={`theme-option${active ? ' selected' : ''}`}
      onClick={onClick}
      aria-pressed={active}
    >
      {icon}
      <span>{label}</span>
      {active && <Check size={15} className="theme-check" />}
    </button>
  )
}

function PreferenceRow({
  title,
  description,
  checked,
  onChange
}: {
  title: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}): ReactNode {
  return (
    <label className="preference-row">
      <span className="preference-copy">
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch" aria-hidden="true" />
    </label>
  )
}

export default App
