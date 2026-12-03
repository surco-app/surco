import { writeSync } from 'node:fs'
import { app, BrowserWindow, dialog } from 'electron'

if (process.platform === 'darwin') {
  app.setActivationPolicy('accessory')
  BrowserWindow.prototype.show = function show() {
    this.emit('show')
  }
  BrowserWindow.prototype.focus = function focus() {}
  // A native dialog over the hidden window can never be answered, so the step that awaits it
  // waits forever with no error. Stopping the app names the question and fails the run now.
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
      const said = opts.message ?? opts.title ?? opts.defaultPath ?? '(no message)'
      const refused = `[quiet launch] native dialog refused: ${name} "${said}"`
      writeSync(2, `${refused}\n`)
      app.exit(1)
      throw new Error(refused)
    }
  }
}
BrowserWindow.getFocusedWindow = () => BrowserWindow.getAllWindows()[0] ?? null
await import(process.env.SURCO_MAIN_ENTRY)
