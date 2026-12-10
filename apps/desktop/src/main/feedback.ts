import { readFile } from 'node:fs/promises'
import { app, ipcMain, net, shell } from 'electron'
import log from 'electron-log/main'
import type { FeedbackForm, FeedbackOutcome } from '../shared/feedback'
import { recentContextLines } from './errorReport'

const ISSUE_URL = 'https://github.com/surco-app/surco/issues/new'
export const FEEDBACK_ENDPOINT = 'https://getsurco.app/api/feedback'

// GitHub answers 414 past roughly 8 KB of URL and the user gets a browser error page
// instead of the issue form, so the body is trimmed to fit rather than risk the whole
// report bouncing.
export const MAX_URL_LENGTH = 7500

// How many errors ride along, with the entries before each and its first stack frames.
// A typical log holds a handful; the caps bound what a pathological one could push into
// the URL.
const REPORT_LOG_ERRORS = 40
const REPORT_LOG_BEFORE = 40
const REPORT_LOG_FRAMES = 8
const REPORT_LOG_WARNINGS = 40

const OS_LABEL: Record<string, string> = {
  darwin: 'macOS',
  win32: 'Windows',
  linux: 'Linux',
}

interface FeedbackContext {
  version: string
  platform: string
  error?: string
  stack?: string
  // Log lines around recent errors, already stripped of directory paths by errorReport.ts —
  // this body becomes a public issue.
  logLines?: string[]
}

function buildBody({ version, platform, error, stack, logLines }: FeedbackContext): string {
  const os = OS_LABEL[platform] ?? platform
  const sections = [
    '### Qué pasó\n\n<!-- Cuéntanos qué estabas haciendo. -->\n',
    `### Entorno\n\n- Surco: ${version}\n- Sistema: ${os}`,
  ]
  if (error) sections.push(`### Error\n\n\`\`\`\n${error}\n\`\`\``)
  if (stack) sections.push(`### Stack\n\n\`\`\`\n${stack}\n\`\`\``)
  if (logLines?.length) sections.push(`### Log\n\n\`\`\`\n${logLines.join('\n')}\n\`\`\``)
  return sections.join('\n\n')
}

// Cuts the body from the front: the newest log lines sit at the end and describe the
// crash being reported, so an oversized report loses its oldest context, not the part
// that matters. The marker keeps the truncation visible to whoever reads the issue.
function fitToLimit(title: string, body: string): string {
  const withBody = (text: string): string =>
    `${ISSUE_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`
  if (withBody(body).length <= MAX_URL_LENGTH) return withBody(body)
  const marker = '_(log truncado)_\n\n'
  let lo = 0
  let hi = body.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (withBody(marker + body.slice(body.length - mid)).length <= MAX_URL_LENGTH) lo = mid
    else hi = mid - 1
  }
  return withBody(marker + body.slice(body.length - lo))
}

// Builds a prefilled GitHub issue: version, OS and whatever failed, so a report lands
// actionable without the user digging anything up. It replaces a mailto:, which only
// worked for users with a mail client configured — on Windows, typically nobody.
export function buildIssueUrl(ctx: FeedbackContext): string {
  const title = ctx.error ? `[${ctx.version}] ${ctx.error}` : `[${ctx.version}] Comentarios`
  return fitToLimit(title.slice(0, 120), buildBody(ctx))
}

// The log lines a report carries, read on demand — never at startup, since the log
// can sit on a slow volume.
async function readRecentErrors(): Promise<string[]> {
  const contents = await readFile(log.transports.file.getFile().path, 'utf8')
  return recentContextLines(contents, {
    errors: REPORT_LOG_ERRORS,
    before: REPORT_LOG_BEFORE,
    frames: REPORT_LOG_FRAMES,
    warnings: REPORT_LOG_WARNINGS,
  })
}

// Opens the report in the browser. This deliberately does NOT go through the window's
// open handler: that one only lets http/https reach the OS (see navigation.ts), and a
// mailto: was denied there in silence — every report a user sent went nowhere. An
// unreadable log costs the log section, not the report; a refused open is logged
// rather than thrown so a failed report can't take the IPC call down.
export async function openFeedbackReport(
  context: FeedbackContext,
  openExternal: (url: string) => Promise<void> = shell.openExternal,
  readErrors: () => Promise<string[]> = readRecentErrors,
): Promise<void> {
  let logLines: string[] = []
  try {
    logLines = await readErrors()
  } catch (err) {
    log.warn('feedback: could not read the log', err)
  }
  try {
    await openExternal(buildIssueUrl({ ...context, logLines }))
  } catch (err) {
    log.warn('feedback: could not open the issue form', err)
  }
}

export function buildReportText({
  version,
  platform,
  error,
  stack,
  logLines,
}: FeedbackContext): string {
  const sections = [`Surco ${version} · ${OS_LABEL[platform] ?? platform}`]
  if (error) sections.push(error)
  if (stack) sections.push(stack)
  if (logLines?.length) sections.push(logLines.join('\n'))
  return sections.join('\n\n')
}

type Post = (url: string, init: RequestInit) => Promise<Response>

async function readErrorsOrNone(readErrors: () => Promise<string[]>): Promise<string[]> {
  try {
    return await readErrors()
  } catch (err) {
    log.warn('feedback: could not read the log', err)
    return []
  }
}

// The web function refuses a body over 64 KB (MAX_BODY_BYTES in apps/web) with a 413, and
// the whole report is lost with it. The oldest log lines go first until it fits: the newest
// are about what the person is writing about.
const MAX_FEEDBACK_BYTES = 64 * 1024

function fittedBody(report: { logLines?: string[] } & Record<string, unknown>): string {
  const bytes = (body: string) => new TextEncoder().encode(body).length
  const body = JSON.stringify(report)
  if (!report.logLines || bytes(body) <= MAX_FEEDBACK_BYTES) return body
  let lo = 0
  let hi = report.logLines.length
  while (lo < hi) {
    const keep = Math.ceil((lo + hi) / 2)
    const tried = JSON.stringify({ ...report, logLines: report.logLines.slice(-keep) })
    if (bytes(tried) <= MAX_FEEDBACK_BYTES) lo = keep
    else hi = keep - 1
  }
  return JSON.stringify({ ...report, logLines: report.logLines.slice(report.logLines.length - lo) })
}

export async function sendFeedback(
  { email, message, attachReport, error, stack }: FeedbackForm,
  { version, platform }: { version: string; platform: string },
  post: Post = (url, init) => net.fetch(url, init),
  readErrors: () => Promise<string[]> = readRecentErrors,
): Promise<FeedbackOutcome> {
  const report = attachReport
    ? { version, platform, error, stack, logLines: await readErrorsOrNone(readErrors) }
    : {}
  try {
    const res = await post(FEEDBACK_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: fittedBody({ email, message, ...report }),
    })
    return res.ok ? 'sent' : 'failed'
  } catch (err) {
    log.warn('feedback: could not send', err)
    return 'failed'
  }
}

async function reportText(error?: string, stack?: string): Promise<string> {
  return buildReportText({
    version: app.getVersion(),
    platform: process.platform,
    error,
    stack,
    logLines: await readErrorsOrNone(readRecentErrors),
  })
}

// The renderer names only the error text and stack, never the URL, so the navigation
// guard stays strict: version and platform are read here and a compromised renderer
// has no way to point this at a scheme of its choosing.
export function registerFeedbackIpc(): void {
  ipcMain.handle('feedback:open', (_e, error?: string, stack?: string) =>
    openFeedbackReport({ version: app.getVersion(), platform: process.platform, error, stack }),
  )
  ipcMain.handle('feedback:report', (_e, error?: string, stack?: string) =>
    reportText(error, stack),
  )
  ipcMain.handle('feedback:send', (_e, form: FeedbackForm) =>
    sendFeedback(form, { version: app.getVersion(), platform: process.platform }),
  )
}
