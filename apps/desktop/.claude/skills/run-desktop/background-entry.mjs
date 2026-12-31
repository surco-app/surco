import { appendFileSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { app, BrowserWindow, dialog } from 'electron'
import { dialogVerdict, foreground, isolateHome } from './quiet-launch.mjs'

try {
  isolateHome(app, process.env.SURCO_TEST_HOME, homedir())
} catch (error) {
  writeSync(2, `${error.message}\n`)
  app.exit(1)
  throw error
}

if (!foreground) goQuiet()

await import(process.env.SURCO_MAIN_ENTRY)

function goQuiet() {
  app.setActivationPolicy('accessory')
  BrowserWindow.prototype.show = function show() {
    this.emit('show')
  }
  BrowserWindow.prototype.focus = function focus() {}
  BrowserWindow.getFocusedWindow = () => BrowserWindow.getAllWindows()[0] ?? null

  const note = (line) => {
    writeSync(2, `${line}\n`)
    if (process.env.SURCO_QUIET_NOTES) appendFileSync(process.env.SURCO_QUIET_NOTES, `${line}\n`)
  }

  for (const name of [
    'showMessageBox',
    'showMessageBoxSync',
    'showOpenDialog',
    'showOpenDialogSync',
    'showSaveDialog',
    'showSaveDialogSync',
  ]) {
    dialog[name] = (...args) => {
      const opts = args.find((a) => a && !(a instanceof BrowserWindow)) ?? {}
      const said = `${name} "${opts.message ?? opts.title ?? opts.defaultPath ?? '(no message)'}"`
      if (dialogVerdict(name, opts) === 'answer') {
        note(`[quiet launch] native dialog answered: ${said}`)
        return name.endsWith('Sync') ? 0 : Promise.resolve({ response: 0, checkboxChecked: false })
      }
      // The step awaiting this answer would wait forever with no error, so the app stops here
      // and the script fails at once with the question named.
      note(`[quiet launch] native dialog refused: ${said}`)
      app.exit(1)
      throw new Error(`[quiet launch] native dialog refused: ${said}`)
    }
  }
}
