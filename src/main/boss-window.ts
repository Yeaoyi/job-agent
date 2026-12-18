import { BrowserWindow, clipboard, shell } from 'electron'
import type { BossAssistantEvent, BossAssistantStatus } from '../shared/data'
import { isBossUrl } from '../shared/boss-application'

type InspectionResult = 'waiting-login' | 'waiting-verification' | 'filled' | 'not-found'
type BossSession = {
  window: BrowserWindow
  greeting: string
  attempts: number
  timer?: NodeJS.Timeout
  stopped: boolean
  tryFill: () => Promise<void>
  emitStatus?: (status: BossAssistantStatus) => void
}
type OpenOptions = {
  applicationId: string
  url: string
  greeting: string
  parent?: BrowserWindow
  onStatus: (event: BossAssistantEvent) => void
}

const sessions = new Map<string, BossSession>()
const inspectionScript = (greeting: string): string => `(() => {
  const greeting = ${JSON.stringify(greeting)};
  const visible = (element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 20 && rect.height > 15 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  const firstVisible = (selectors) => selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector))).find(visible);
  const verification = firstVisible(['[class*="captcha"]', '[id*="captcha"]', '[class*="verify"]', 'iframe[src*="captcha"]', 'iframe[src*="verify"]']);
  if (verification) return 'waiting-verification';
  const login = firstVisible(['input[type="password"]', 'input[placeholder*="手机号"]', 'input[placeholder*="手机号码"]', '[class*="login"] input']);
  if (login || /login|signin/i.test(location.pathname)) return 'waiting-login';
  const editor = firstVisible([
    '.chat-input textarea', '.chat-input [contenteditable="true"]', '.chat-input-box textarea',
    '.chat-input-box [contenteditable="true"]', 'textarea[placeholder*="消息"]',
    'textarea[placeholder*="沟通"]', 'textarea[placeholder*="回复"]', 'textarea[placeholder*="招呼"]',
    '[contenteditable="true"][aria-label*="消息"]', '[contenteditable="true"][data-placeholder*="消息"]'
  ]);
  if (!editor) return 'not-found';
  editor.focus();
  if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'value')?.set;
    setter ? setter.call(editor, greeting) : (editor.value = greeting);
  } else editor.textContent = greeting;
  editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: greeting }));
  editor.dispatchEvent(new Event('change', { bubbles: true }));
  return 'filled';
})()`

function statusMessage(status: BossAssistantStatus): string {
  return {
    opening: '正在打开 BOSS 岗位页面',
    'waiting-login': '等待你完成 BOSS 登录',
    'waiting-verification': '等待你完成平台验证',
    'finding-input': '正在查找沟通输入框',
    filled: '开场语已填入，请核对后手动发送',
    'manual-required': '未找到输入框，请手动粘贴开场语',
    closed: 'BOSS 辅助窗口已关闭',
    stopped: '已停止本次辅助'
  }[status]
}

export async function openBossApplicationWindow(options: OpenOptions): Promise<void> {
  const { applicationId, url, greeting, parent, onStatus } = options
  if (!isBossUrl(url)) throw new Error('BOSS 直聘地址无效。')
  clipboard.writeText(greeting)
  if (process.env.JOB_AGENT_DISABLE_BOSS_WINDOW === '1') {
    await shell.openExternal(url)
    onStatus({
      applicationId,
      status: 'manual-required',
      message: statusMessage('manual-required'),
      at: new Date().toISOString()
    })
    return
  }
  const previous = sessions.get(applicationId)
  if (previous && !previous.window.isDestroyed()) previous.window.close()
  const window = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: `${statusMessage('opening')} · 秋招投递助手`,
    ...(parent ? { parent } : {}),
    webPreferences: {
      partition: 'persist:job-agent-boss',
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  })
  const session: BossSession = {
    window,
    greeting,
    attempts: 0,
    stopped: false,
    tryFill: async () => undefined
  }
  sessions.set(applicationId, session)
  let lastStatus: BossAssistantStatus | undefined
  const emit = (status: BossAssistantStatus): void => {
    if (lastStatus === status) return
    lastStatus = status
    if (!window.isDestroyed()) window.setTitle(`${statusMessage(status)} · 秋招投递助手`)
    onStatus({
      applicationId,
      status,
      message: statusMessage(status),
      at: new Date().toISOString()
    })
  }
  session.emitStatus = emit
  const stopTimer = (): void => {
    if (session.timer) clearInterval(session.timer)
    session.timer = undefined
  }
  session.tryFill = async (): Promise<void> => {
    if (session.stopped || window.isDestroyed() || !isBossUrl(window.webContents.getURL())) return
    session.attempts += 1
    try {
      const result = (await window.webContents.executeJavaScript(
        inspectionScript(session.greeting),
        true
      )) as InspectionResult
      if (result === 'filled') {
        emit('filled')
        stopTimer()
      } else if (result === 'waiting-login' || result === 'waiting-verification') emit(result)
      else if (session.attempts >= 120) {
        emit('manual-required')
        stopTimer()
      } else emit('finding-input')
    } catch {
      if (session.attempts >= 120) {
        emit('manual-required')
        stopTimer()
      }
    }
  }
  window.webContents.setWindowOpenHandler(({ url: nextUrl }) => {
    if (isBossUrl(nextUrl)) void window.loadURL(nextUrl)
    else if (/^https:\/\//i.test(nextUrl)) void shell.openExternal(nextUrl)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, nextUrl) => {
    if (isBossUrl(nextUrl)) return
    event.preventDefault()
    if (/^https:\/\//i.test(nextUrl)) void shell.openExternal(nextUrl)
  })
  window.webContents.on('did-start-loading', () => emit('opening'))
  window.webContents.on('did-finish-load', () => void session.tryFill())
  window.webContents.on('did-navigate-in-page', () => void session.tryFill())
  window.on('closed', () => {
    stopTimer()
    if (sessions.get(applicationId) === session) {
      sessions.delete(applicationId)
      emit(session.stopped ? 'stopped' : 'closed')
    }
  })
  emit('opening')
  try {
    await window.loadURL(url)
    window.show()
    session.timer = setInterval(() => void session.tryFill(), 1000)
    void session.tryFill()
  } catch (error) {
    window.destroy()
    throw new Error(
      `无法打开 BOSS 直聘页面：${error instanceof Error ? error.message : '加载失败'}`
    )
  }
}

export async function controlBossApplicationWindow(
  applicationId: string,
  action: 'refill' | 'copy' | 'stop'
): Promise<boolean> {
  const session = sessions.get(applicationId)
  if (!session || session.window.isDestroyed()) return false
  if (action === 'copy') {
    clipboard.writeText(session.greeting)
    return true
  }
  if (action === 'stop') {
    session.stopped = true
    if (session.timer) clearInterval(session.timer)
    session.timer = undefined
    session.emitStatus?.('stopped')
    return true
  }
  session.stopped = false
  session.attempts = 0
  session.window.focus()
  await session.tryFill()
  if (!session.timer) session.timer = setInterval(() => void session.tryFill(), 1000)
  return true
}
