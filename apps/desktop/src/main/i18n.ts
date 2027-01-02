// The native menu bar is built in the main process, which can't reach the
// renderer's i18next instance. These strings mirror the renderer's language
// detection (navigator.language vs app.getLocale()) so the menu matches the
// rest of the UI. Items backed by an Electron `role` stay in the OS language,
// even when the app preference is pinned; only custom labels can follow this locale.
import ca from './locales/ca.json'
import itIT from './locales/it.json'
import ja from './locales/ja.json'

export type MenuLang = 'es' | 'en' | 'de' | 'fr' | 'pt-BR' | 'ja' | 'ca' | 'it'

interface MenuStrings {
  settings: string
  feedback: string
  file: string
  add: string
  info: string
  reveal: string
  revealWin: string
  rename: string
  findReplace: string
  addAppleMusic: string
  remove: string
  removeAll: string
  reopenLastSession: string
  recorder: string
  vinylLabel: string
  splitSide: string
  newSession: string
  exportUsb: string
  musicDuplicates: string
  processCurrent: string
  processAll: string
  tools: string
  view: string
  palette: string
  activity: string
  backups: string
  listWaves: string
  stackedWaves: string
  listPositions: string
  railNames: string
  sidebar: string
  stats: string
  tracks: string
  analyzeQuality: string
  selectAllTracks: string
  fillAll: string
  fillMeasured: string
  reviewList: string
  trashSelected: string
  search: string
  play: string
  prev: string
  next: string
  help: string
  faq: string
  guide: string
  setupAssistant: string
  website: string
  // The About panel's credits block: authorship and the people whose ideas and
  // feedback shape Surco.
  aboutCredits: string
  checkUpdates: string
  upToDate: string
  updatesDevOnly: string
  updatesFromStore: string
  conflictExists: string
  conflictReserved: string
  conflictOverwrite: string
  conflictKeepBoth: string
  conflictSkip: string
  conflictApplyRemaining: string
  appleMusicGone: string
  engineQuitMessage: string
  engineQuitDetail: string
  engineQuitDetailUsb: string
  engineQuitDetailRestore: string
  engineQuitDetailRemoval: string
  engineQuitConfirm: string
  engineQuitCancel: string
  engineOpenError: string
  traktorQuitMessage: string
  traktorQuitDetail: string
  traktorQuitDetailRestore: string
  traktorQuitConfirm: string
  traktorQuitCancel: string
  traktorSyncBlocked: string
  rekordboxQuitMessage: string
  rekordboxQuitDetail: string
  rekordboxQuitDetailUsb: string
  rekordboxQuitDetailRestore: string
  rekordboxQuitConfirm: string
  rekordboxQuitCancel: string
  virtualdjQuitMessage: string
  virtualdjQuitDetailRestore: string
  virtualdjQuitDetailDuplicates: string
  virtualdjQuitDetailRemoval: string
  virtualdjQuitConfirm: string
  virtualdjQuitCancel: string
  rekordboxSyncBlocked: string
  engineSyncBlocked: string
  quitBusyMessage: string
  quitBusyDetail: string
  quitBusyConfirm: string
  quitBusyCancel: string
  quitUsbMessage: string
  quitUsbDetail: string
  quitUsbCancel: string
  quitRecordingMessage: string
  quitRecordingDetail: string
  quitRecordingCancel: string
  quitCuesMessage: string
  quitCuesDetail: string
  quitCuesCancel: string
  quitPlayingMessage: string
  quitPlayingConfirm: string
  quitPlayingCancel: string
  dialogConfigDir: string
  dialogPickTracks: string
  dialogOutputDir: string
  dialogRecordingsDir: string
  dialogLostFiles: string
  dialogEngineLibrary: string
  dialogVirtualdjLibrary: string
  dialogTraktorCollection: string
  dialogRekordboxCollection: string
  dialogExportCover: string
  dialogExportRekordbox: string
  dialogExportTraktor: string
  dialogExportSerato: string
  dialogSaveQualityReport: string
  dialogSaveStats: string
  dialogStatsFileName: string
  dialogExportM3u: string
  dialogExportSettings: string
  dialogImportSettings: string
  dialogExportCueFlow: string
  dialogImportCueFlow: string
  cueFlowFileType: string
}

const strings: Record<MenuLang, MenuStrings> = {
  ja,
  ca,
  it: itIT,
  es: {
    settings: 'Ajustes…',
    feedback: 'Enviar comentarios…',
    file: 'Archivo',
    add: 'Añadir pistas…',
    info: 'Información',
    reveal: 'Mostrar en Finder',
    revealWin: 'Mostrar en el Explorador',
    rename: 'Generar nombre del archivo…',
    findReplace: 'Buscar y reemplazar…',
    addAppleMusic: 'Añadir a Apple Music',
    remove: 'Quitar de Surco',
    removeAll: 'Vaciar la lista',
    reopenLastSession: 'Reabrir la última sesión',
    recorder: 'Grabar…',
    vinylLabel: 'Etiqueta de vinilo…',
    splitSide: 'Separar en pistas…',
    newSession: 'Sesión automática…',
    exportUsb: 'Exportar a USB…',
    musicDuplicates: 'Duplicados en Apple Music…',
    processCurrent: 'Convertir pista',
    processAll: 'Convertir todo',
    tools: 'Herramientas',
    view: 'Ver',
    palette: 'Paleta de comandos',
    activity: 'Actividad',
    backups: 'Copias',
    listWaves: 'Mostrar ondas en la lista',
    stackedWaves: 'Ondas apiladas',
    listPositions: 'Mostrar números',
    railNames: 'Mostrar nombres de las fuentes',
    sidebar: 'Mostrar barra lateral',
    stats: 'Estadísticas',
    tracks: 'Pistas',
    analyzeQuality: 'Analizar calidad',
    selectAllTracks: 'Seleccionar todas las pistas',
    fillAll: 'Rellenar desde el nombre del archivo, toda la lista…',
    fillMeasured: 'Rellenar BPM y tonalidad',
    reviewList: 'Revisar metadatos…',
    trashSelected: 'Mover la selección a la papelera…',
    search: 'Buscar en la lista de pistas',
    play: 'Reproducir / pausar',
    prev: 'Pista anterior',
    next: 'Pista siguiente',
    help: 'Ayuda',
    faq: 'Preguntas frecuentes',
    guide: 'Guía de uso',
    setupAssistant: 'Asistente de configuración…',
    website: 'Sitio web de Surco',
    aboutCredits:
      'Hecha con cariño por Vicent Gozalbes\nvigosan@gmail.com\n\nGracias a @djotas y a quienes\naportan ideas y feedback.\n\nEtiquetas de vinilo con HarmonyOS Sans Fonts\n\ngetsurco.app',
    checkUpdates: 'Buscar actualizaciones…',
    upToDate: 'Ya tienes la última versión de Surco.',
    updatesDevOnly: 'Las actualizaciones solo están disponibles en la app instalada.',
    updatesFromStore: 'Esta copia de Surco viene de la Microsoft Store y se actualiza desde allí.',
    conflictExists: 'Ya existe un archivo con ese nombre en la carpeta de destino.',
    conflictReserved:
      'Otra pista de esta conversión se va a guardar con este mismo nombre y aún no está escrita. Con Sobrescribir o Conservar ambos, esta se guarda con un número añadido al nombre.',
    conflictOverwrite: 'Sobrescribir',
    conflictKeepBoth: 'Conservar ambos',
    conflictSkip: 'Saltar',
    conflictApplyRemaining: 'Aplicar al resto de conflictos de esta conversión',
    appleMusicGone: 'La pista ya no está en tu biblioteca de Apple Music.',
    engineQuitMessage: 'Engine DJ está abierto',
    engineQuitDetail:
      'Surco necesita cerrarlo para escribir en su biblioteca. Engine DJ se cerrará de forma segura; puedes volver a abrirlo cuando termine la conversión.',
    engineQuitDetailUsb:
      'Surco necesita cerrarlo para exportar tus playlists al USB. Engine DJ se cerrará de forma segura y puedes volver a abrirlo cuando termine la exportación al USB.',
    engineQuitDetailRestore:
      'Surco necesita cerrarlo para restaurar tu biblioteca. Engine DJ se cerrará de forma segura; no lo vuelvas a abrir hasta que Surco termine de restaurar.',
    engineQuitDetailRemoval:
      'Surco necesita cerrarlo para sacar de sus playlists las pistas que borras. Engine DJ se cerrará de forma segura. Puedes volver a abrirlo cuando Surco termine.',
    engineQuitConfirm: 'Cerrar Engine DJ',
    engineQuitCancel: 'Cancelar',
    engineOpenError: 'Cierra Engine DJ antes de convertir: tiene la biblioteca abierta.',
    traktorQuitMessage: 'Traktor está abierto',
    traktorQuitDetail:
      'Surco necesita cerrarlo para escribir en collection.nml. Traktor se cerrará de forma segura y puedes volver a abrirlo enseguida.',
    traktorQuitDetailRestore:
      'Surco necesita cerrarlo para restaurar collection.nml. Traktor se cerrará de forma segura; no lo vuelvas a abrir hasta que Surco termine de restaurar.',
    traktorQuitConfirm: 'Cerrar Traktor',
    traktorQuitCancel: 'Cancelar',
    traktorSyncBlocked: 'La colección de Traktor no se ha actualizado: Traktor sigue abierto.',
    rekordboxQuitMessage: 'rekordbox está abierto',
    rekordboxQuitDetail:
      'Surco necesita cerrarlo para actualizar tu colección. rekordbox se cerrará de forma segura y puedes volver a abrirlo enseguida.',
    rekordboxQuitDetailUsb:
      'Surco necesita cerrarlo para exportar tus playlists al USB. rekordbox se cerrará de forma segura y puedes volver a abrirlo cuando termine la exportación al USB.',
    rekordboxQuitDetailRestore:
      'Surco necesita cerrarlo para restaurar tu colección. rekordbox se cerrará de forma segura; no lo vuelvas a abrir hasta que Surco termine de restaurar.',
    rekordboxQuitConfirm: 'Cerrar rekordbox',
    rekordboxQuitCancel: 'Cancelar',
    virtualdjQuitMessage: 'VirtualDJ está abierto',
    virtualdjQuitDetailRestore:
      'Surco no cierra VirtualDJ por ti. Ciérralo tú para restaurar su biblioteca y no lo vuelvas a abrir hasta que Surco termine de restaurar.',
    virtualdjQuitDetailDuplicates:
      'Surco no cierra VirtualDJ por ti. Ciérralo tú para que las copias que quitaste pasen a las que te quedas, y no lo vuelvas a abrir hasta que Surco termine.',
    virtualdjQuitDetailRemoval:
      'Surco no cierra VirtualDJ por ti. Ciérralo tú para que las pistas que borras salgan de su biblioteca, y no lo vuelvas a abrir hasta que Surco termine.',
    virtualdjQuitConfirm: 'Ya lo he cerrado',
    virtualdjQuitCancel: 'Cancelar',
    rekordboxSyncBlocked:
      'La colección de rekordbox no se ha actualizado: rekordbox sigue abierto. Ciérralo y vuelve a convertir para que apunte al archivo nuevo.',
    engineSyncBlocked:
      'La biblioteca de Engine DJ no se ha actualizado: Engine DJ sigue abierto. Ciérralo y vuelve a convertir para que apunte al archivo nuevo.',
    quitBusyMessage: 'Hay conversiones en curso',
    quitBusyDetail:
      'Si sales ahora se detendrán {n} conversiones y las pistas que faltan se quedarán sin convertir.',
    quitBusyConfirm: 'Salir igualmente',
    quitBusyCancel: 'Seguir convirtiendo',
    quitUsbMessage: 'Hay una exportación al USB en curso',
    quitUsbDetail:
      'Si sales ahora, Surco parará al acabar la canción que está copiando, o esperará a que termine de escribir la base de datos, y después se cerrará.',
    quitUsbCancel: 'Seguir exportando',
    quitRecordingMessage: 'Hay una grabación en curso',
    quitRecordingDetail: 'Si sales ahora, la grabación se para y se guarda lo grabado hasta aquí.',
    quitRecordingCancel: 'Seguir grabando',
    quitCuesMessage: 'Hay cues sin guardar',
    quitCuesDetail: 'Si sales ahora se perderán los cambios de cues que no has guardado.',
    quitCuesCancel: 'Volver a los cues',
    quitPlayingMessage: '¿Salir de Surco?',
    quitPlayingConfirm: 'Salir',
    quitPlayingCancel: 'Seguir escuchando',
    dialogConfigDir: 'Carpeta de configuración',
    dialogPickTracks: 'Selecciona pistas',
    dialogOutputDir: 'Carpeta de salida',
    dialogRecordingsDir: 'Carpeta de las grabaciones',
    dialogLostFiles: 'Carpeta donde buscar los archivos',
    dialogEngineLibrary: 'Biblioteca de Engine DJ',
    dialogVirtualdjLibrary: 'Carpeta de VirtualDJ',
    dialogTraktorCollection: 'Colección de Traktor',
    dialogRekordboxCollection: 'Colección de rekordbox',
    dialogExportCover: 'Exporta la carátula',
    dialogExportRekordbox: 'Exporta a rekordbox',
    dialogExportTraktor: 'Exporta a Traktor',
    dialogExportSerato: 'Exporta a Serato',
    dialogSaveQualityReport: 'Guarda el informe de calidad',
    dialogSaveStats: 'Guarda tus estadísticas',
    dialogStatsFileName: 'Mis estadísticas de Surco.png',
    dialogExportM3u: 'Exporta a M3U8',
    dialogExportSettings: 'Exporta la configuración',
    dialogImportSettings: 'Importa la configuración',
    dialogExportCueFlow: 'Exporta el flujo',
    dialogImportCueFlow: 'Importa un flujo',
    cueFlowFileType: 'Flujo de Surco',
  },
  en: {
    settings: 'Settings…',
    feedback: 'Send feedback…',
    file: 'File',
    add: 'Add tracks…',
    info: 'Info',
    reveal: 'Reveal in Finder',
    revealWin: 'Show in File Explorer',
    rename: 'Build file name…',
    findReplace: 'Find & Replace…',
    addAppleMusic: 'Add to Apple Music',
    remove: 'Remove from Surco',
    removeAll: 'Remove all',
    reopenLastSession: 'Reopen last session',
    recorder: 'Record…',
    vinylLabel: 'Vinyl label…',
    splitSide: 'Split into tracks…',
    newSession: 'Automatic session…',
    exportUsb: 'Export to USB…',
    musicDuplicates: 'Duplicates in Apple Music…',
    processCurrent: 'Convert track',
    processAll: 'Convert all',
    tools: 'Tools',
    view: 'View',
    palette: 'Command palette',
    activity: 'Activity',
    backups: 'Backups',
    listWaves: 'Show Waveforms in List',
    stackedWaves: 'Stacked Waves',
    listPositions: 'Show Numbers',
    railNames: 'Show Source Names',
    sidebar: 'Show Sidebar',
    stats: 'Stats',
    tracks: 'Tracks',
    analyzeQuality: 'Analyze quality',
    selectAllTracks: 'Select all tracks',
    fillAll: 'Fill from file name, whole list…',
    fillMeasured: 'Fill in BPM and key',
    reviewList: 'Review metadata…',
    trashSelected: 'Move selection to Trash…',
    search: 'Search the track list',
    play: 'Play / pause',
    prev: 'Previous track',
    next: 'Next track',
    help: 'Help',
    faq: 'Frequently Asked Questions',
    guide: 'User guide',
    setupAssistant: 'Setup assistant…',
    website: 'Surco website',
    aboutCredits:
      'Made with care by Vicent Gozalbes\nvigosan@gmail.com\n\nThanks to @djotas and everyone\nwho shares ideas and feedback.\n\nVinyl labels use HarmonyOS Sans Fonts\n\ngetsurco.app',
    checkUpdates: 'Check for Updates…',
    upToDate: "You're on the latest version of Surco.",
    updatesDevOnly: 'Updates are only available in the installed app.',
    updatesFromStore: 'This copy of Surco comes from the Microsoft Store and updates through it.',
    conflictExists: 'A file with this name already exists in the destination folder.',
    conflictReserved:
      'Another track in this conversion is being saved under this same name and has not been written yet. Overwrite or Keep both saves this one with a number added to its name.',
    conflictOverwrite: 'Overwrite',
    conflictKeepBoth: 'Keep both',
    conflictSkip: 'Skip',
    conflictApplyRemaining: 'Apply to the rest of this conversion’s conflicts',
    appleMusicGone: 'The track is no longer in your Apple Music library.',
    engineQuitMessage: 'Engine DJ is open',
    engineQuitDetail:
      'Surco needs to close it to write into its library. Engine DJ will quit safely; reopen it once the conversion finishes.',
    engineQuitDetailUsb:
      'Surco needs to close it to export your playlists to the USB drive. Engine DJ will quit safely and you can reopen it once the export to the USB drive finishes.',
    engineQuitDetailRestore:
      'Surco needs to close it to restore your library. Engine DJ will quit safely; keep it closed until Surco finishes restoring.',
    engineQuitDetailRemoval:
      'Surco needs to close it to take the tracks you delete out of its playlists. Engine DJ will quit safely. Reopen it once Surco finishes.',
    engineQuitConfirm: 'Close Engine DJ',
    engineQuitCancel: 'Cancel',
    engineOpenError: 'Close Engine DJ before converting: it has the library open.',
    traktorQuitMessage: 'Traktor is open',
    traktorQuitDetail:
      'Surco needs to close it to write into collection.nml. Traktor will quit safely, and you can reopen it right away.',
    traktorQuitDetailRestore:
      'Surco needs to close it to restore collection.nml. Traktor will quit safely; keep it closed until Surco finishes restoring.',
    traktorQuitConfirm: 'Close Traktor',
    traktorQuitCancel: 'Cancel',
    traktorSyncBlocked: "Traktor's collection was not updated: Traktor is still open.",
    rekordboxQuitMessage: 'rekordbox is open',
    rekordboxQuitDetail:
      'Surco needs to close it to update your collection. rekordbox will be closed safely and you can reopen it right away.',
    rekordboxQuitDetailUsb:
      'Surco needs to close it to export your playlists to the USB drive. rekordbox will be closed safely and you can reopen it once the export to the USB drive finishes.',
    rekordboxQuitDetailRestore:
      'Surco needs to close it to restore your collection. rekordbox will be closed safely; keep it closed until Surco finishes restoring.',
    rekordboxQuitConfirm: 'Close rekordbox',
    rekordboxQuitCancel: 'Cancel',
    virtualdjQuitMessage: 'VirtualDJ is open',
    virtualdjQuitDetailRestore:
      'Surco does not close VirtualDJ for you. Close it yourself to restore its library, and keep it closed until Surco finishes restoring.',
    virtualdjQuitDetailDuplicates:
      'Surco does not close VirtualDJ for you. Close it yourself so the copies you removed move to the ones you kept, and keep it closed until Surco finishes.',
    virtualdjQuitDetailRemoval:
      'Surco does not close VirtualDJ for you. Close it yourself so the tracks you delete leave its library, and keep it closed until Surco finishes.',
    virtualdjQuitConfirm: 'I closed it',
    virtualdjQuitCancel: 'Cancel',
    rekordboxSyncBlocked:
      "rekordbox's collection was not updated: rekordbox is still open. Close it and convert again so it points at the new file.",
    engineSyncBlocked:
      "Engine DJ's library was not updated: Engine DJ is still open. Close it and convert again so it points at the new file.",
    quitBusyMessage: 'Conversions are still running',
    quitBusyDetail:
      'Quitting now stops {n} conversions, and the tracks still queued will be left unconverted.',
    quitBusyConfirm: 'Quit anyway',
    quitBusyCancel: 'Keep converting',
    quitUsbMessage: 'A USB export is still running',
    quitUsbDetail:
      'If you quit now, Surco stops after the track it is copying, or waits until it has finished writing the database, and then closes.',
    quitUsbCancel: 'Keep exporting',
    quitRecordingMessage: 'A recording is still running',
    quitRecordingDetail: 'If you quit now, the recording stops and what it has so far is saved.',
    quitRecordingCancel: 'Keep recording',
    quitCuesMessage: 'Some cues are not saved',
    quitCuesDetail: 'If you quit now, the cue changes you have not saved will be lost.',
    quitCuesCancel: 'Back to the cues',
    quitPlayingMessage: 'Quit Surco?',
    quitPlayingConfirm: 'Quit',
    quitPlayingCancel: 'Keep listening',
    dialogConfigDir: 'Settings folder',
    dialogPickTracks: 'Choose tracks',
    dialogOutputDir: 'Output folder',
    dialogRecordingsDir: 'Recordings folder',
    dialogLostFiles: 'Folder to look for the files in',
    dialogEngineLibrary: 'Engine DJ library',
    dialogVirtualdjLibrary: 'VirtualDJ folder',
    dialogTraktorCollection: 'Traktor collection',
    dialogRekordboxCollection: 'rekordbox collection',
    dialogExportCover: 'Export the artwork',
    dialogExportRekordbox: 'Export to rekordbox',
    dialogExportTraktor: 'Export to Traktor',
    dialogExportSerato: 'Export to Serato',
    dialogSaveQualityReport: 'Save the quality report',
    dialogSaveStats: 'Save your stats',
    dialogStatsFileName: 'My Surco stats.png',
    dialogExportM3u: 'Export to M3U8',
    dialogExportSettings: 'Export the settings',
    dialogImportSettings: 'Import the settings',
    dialogExportCueFlow: 'Export the flow',
    dialogImportCueFlow: 'Import a flow',
    cueFlowFileType: 'Surco flow',
  },
  de: {
    settings: 'Einstellungen…',
    feedback: 'Feedback senden…',
    file: 'Datei',
    add: 'Tracks hinzufügen…',
    info: 'Informationen',
    reveal: 'Im Finder zeigen',
    revealWin: 'Im Explorer zeigen',
    rename: 'Dateinamen erstellen…',
    findReplace: 'Suchen & Ersetzen…',
    addAppleMusic: 'Zu Apple Music hinzufügen',
    remove: 'Aus Surco entfernen',
    removeAll: 'Liste leeren',
    reopenLastSession: 'Letzte Sitzung wieder öffnen',
    recorder: 'Aufnehmen…',
    vinylLabel: 'Vinyl-Etikett…',
    splitSide: 'In Tracks aufteilen…',
    newSession: 'Automatische Session…',
    exportUsb: 'Auf USB exportieren…',
    musicDuplicates: 'Duplikate in Apple Music…',
    processCurrent: 'Track konvertieren',
    processAll: 'Alle konvertieren',
    tools: 'Werkzeuge',
    view: 'Ansicht',
    palette: 'Befehlspalette',
    activity: 'Aktivität',
    backups: 'Backups',
    listWaves: 'Wellenformen in der Liste zeigen',
    stackedWaves: 'Gestapelte Wellenformen',
    listPositions: 'Nummern zeigen',
    railNames: 'Quellennamen zeigen',
    sidebar: 'Seitenleiste zeigen',
    stats: 'Statistiken',
    tracks: 'Tracks',
    analyzeQuality: 'Qualität analysieren',
    selectAllTracks: 'Alle Tracks auswählen',
    fillAll: 'Aus dem Dateinamen füllen, ganze Liste…',
    fillMeasured: 'BPM und Tonart ausfüllen',
    reviewList: 'Metadaten prüfen…',
    trashSelected: 'Auswahl in den Papierkorb legen…',
    search: 'In der Trackliste suchen',
    play: 'Abspielen / Pause',
    prev: 'Vorheriger Track',
    next: 'Nächster Track',
    help: 'Hilfe',
    faq: 'Häufige Fragen',
    guide: 'Benutzerhandbuch',
    setupAssistant: 'Einrichtungsassistent…',
    website: 'Surco-Website',
    aboutCredits:
      'Mit Sorgfalt gemacht von Vicent Gozalbes\nvigosan@gmail.com\n\nDanke an @djotas und alle, die Ideen\nund Feedback beisteuern.\n\nVinyl-Etiketten mit HarmonyOS Sans Fonts\n\ngetsurco.app',
    checkUpdates: 'Nach Updates suchen…',
    upToDate: 'Du hast bereits die neueste Version von Surco.',
    updatesDevOnly: 'Updates sind nur in der installierten App verfügbar.',
    updatesFromStore:
      'Diese Kopie von Surco stammt aus dem Microsoft Store und wird über ihn aktualisiert.',
    conflictExists: 'Im Zielordner existiert bereits eine Datei mit diesem Namen.',
    conflictReserved:
      'Ein anderer Track dieser Konvertierung wird unter demselben Namen gespeichert und ist noch nicht geschrieben. Mit Überschreiben oder Beide behalten wird dieser mit einer angehängten Nummer gespeichert.',
    conflictOverwrite: 'Überschreiben',
    conflictKeepBoth: 'Beide behalten',
    conflictSkip: 'Überspringen',
    conflictApplyRemaining: 'Auf die übrigen Konflikte dieser Konvertierung anwenden',
    appleMusicGone: 'Der Track ist nicht mehr in deiner Apple Music-Bibliothek.',
    engineQuitMessage: 'Engine DJ ist geöffnet',
    engineQuitDetail:
      'Surco muss es schließen, um in seine Bibliothek zu schreiben. Engine DJ wird sicher beendet; du kannst es nach der Konvertierung wieder öffnen.',
    engineQuitDetailUsb:
      'Surco muss es schließen, um deine Playlists auf den USB-Stick zu exportieren. Engine DJ wird sicher beendet und du kannst es wieder öffnen, sobald der Export auf den USB-Stick fertig ist.',
    engineQuitDetailRestore:
      'Surco muss es schließen, um deine Bibliothek wiederherzustellen. Engine DJ wird sicher beendet; lass es geschlossen, bis Surco mit dem Wiederherstellen fertig ist.',
    engineQuitDetailRemoval:
      'Surco muss es schließen, um die gelöschten Tracks aus seinen Playlists zu nehmen. Engine DJ wird sicher beendet. Du kannst es wieder öffnen, wenn Surco fertig ist.',
    engineQuitConfirm: 'Engine DJ schließen',
    engineQuitCancel: 'Abbrechen',
    engineOpenError: 'Schließ Engine DJ vor dem Konvertieren: Es hat die Bibliothek geöffnet.',
    traktorQuitMessage: 'Traktor ist geöffnet',
    traktorQuitDetail:
      'Surco muss es schließen, um in collection.nml zu schreiben. Traktor wird sicher beendet, und du kannst es gleich wieder öffnen.',
    traktorQuitDetailRestore:
      'Surco muss es schließen, um collection.nml wiederherzustellen. Traktor wird sicher beendet; lass es geschlossen, bis Surco mit dem Wiederherstellen fertig ist.',
    traktorQuitConfirm: 'Traktor schließen',
    traktorQuitCancel: 'Abbrechen',
    traktorSyncBlocked: 'Die Traktor-Sammlung wurde nicht aktualisiert: Traktor ist noch geöffnet.',
    rekordboxQuitMessage: 'rekordbox ist geöffnet',
    rekordboxQuitDetail:
      'Surco muss es schließen, um deine Sammlung zu aktualisieren. rekordbox wird sicher geschlossen und du kannst es gleich wieder öffnen.',
    rekordboxQuitDetailUsb:
      'Surco muss es schließen, um deine Playlists auf den USB-Stick zu exportieren. rekordbox wird sicher geschlossen und du kannst es wieder öffnen, sobald der Export auf den USB-Stick fertig ist.',
    rekordboxQuitDetailRestore:
      'Surco muss es schließen, um deine Sammlung wiederherzustellen. rekordbox wird sicher geschlossen; lass es geschlossen, bis Surco mit dem Wiederherstellen fertig ist.',
    rekordboxQuitConfirm: 'rekordbox schließen',
    rekordboxQuitCancel: 'Abbrechen',
    virtualdjQuitMessage: 'VirtualDJ ist geöffnet',
    virtualdjQuitDetailRestore:
      'Surco schließt VirtualDJ nicht für dich. Schließe es selbst, um seine Bibliothek wiederherzustellen, und lass es geschlossen, bis Surco mit dem Wiederherstellen fertig ist.',
    virtualdjQuitDetailDuplicates:
      'Surco schließt VirtualDJ nicht für dich. Schließe es selbst, damit die entfernten Kopien auf die behaltenen wechseln, und lass es geschlossen, bis Surco fertig ist.',
    virtualdjQuitDetailRemoval:
      'Surco schließt VirtualDJ nicht für dich. Schließe es selbst, damit die gelöschten Tracks aus seiner Bibliothek verschwinden, und lass es geschlossen, bis Surco fertig ist.',
    virtualdjQuitConfirm: 'Ich habe es geschlossen',
    virtualdjQuitCancel: 'Abbrechen',
    rekordboxSyncBlocked:
      'Die rekordbox-Sammlung wurde nicht aktualisiert: rekordbox ist noch geöffnet. Schließe es und konvertiere erneut, damit es auf die neue Datei zeigt.',
    engineSyncBlocked:
      'Die Engine-DJ-Bibliothek wurde nicht aktualisiert: Engine DJ ist noch geöffnet. Schließe es und konvertiere erneut, damit es auf die neue Datei zeigt.',
    quitBusyMessage: 'Es laufen noch Konvertierungen',
    quitBusyDetail:
      'Beim Beenden werden {n} Konvertierungen gestoppt, und die noch wartenden Titel bleiben unkonvertiert.',
    quitBusyConfirm: 'Trotzdem beenden',
    quitBusyCancel: 'Weiter konvertieren',
    quitUsbMessage: 'Ein USB-Export läuft noch',
    quitUsbDetail:
      'Wenn du jetzt beendest, stoppt Surco nach dem Titel, der gerade kopiert wird, oder wartet, bis die Datenbank geschrieben ist, und schließt sich dann.',
    quitUsbCancel: 'Weiter exportieren',
    quitRecordingMessage: 'Es läuft noch eine Aufnahme',
    quitRecordingDetail:
      'Wenn du jetzt beendest, stoppt die Aufnahme und das bisher Aufgenommene wird gespeichert.',
    quitRecordingCancel: 'Weiter aufnehmen',
    quitCuesMessage: 'Es gibt nicht gespeicherte Cues',
    quitCuesDetail:
      'Wenn du jetzt beendest, gehen die nicht gespeicherten Cue-Änderungen verloren.',
    quitCuesCancel: 'Zurück zu den Cues',
    quitPlayingMessage: 'Surco beenden?',
    quitPlayingConfirm: 'Beenden',
    quitPlayingCancel: 'Weiterhören',
    dialogConfigDir: 'Einstellungsordner',
    dialogPickTracks: 'Tracks auswählen',
    dialogOutputDir: 'Ausgabeordner',
    dialogRecordingsDir: 'Ordner für Aufnahmen',
    dialogLostFiles: 'Ordner, in dem die Dateien gesucht werden',
    dialogEngineLibrary: 'Engine-DJ-Bibliothek',
    dialogVirtualdjLibrary: 'VirtualDJ-Ordner',
    dialogTraktorCollection: 'Traktor-Sammlung',
    dialogRekordboxCollection: 'rekordbox-Sammlung',
    dialogExportCover: 'Cover exportieren',
    dialogExportRekordbox: 'Nach rekordbox exportieren',
    dialogExportTraktor: 'Nach Traktor exportieren',
    dialogExportSerato: 'Nach Serato exportieren',
    dialogSaveQualityReport: 'Qualitätsbericht speichern',
    dialogSaveStats: 'Deine Statistik speichern',
    dialogStatsFileName: 'Meine Surco-Statistik.png',
    dialogExportM3u: 'Als M3U8 exportieren',
    dialogExportSettings: 'Einstellungen exportieren',
    dialogImportSettings: 'Einstellungen importieren',
    dialogExportCueFlow: 'Ablauf exportieren',
    dialogImportCueFlow: 'Ablauf importieren',
    cueFlowFileType: 'Surco-Ablauf',
  },
  fr: {
    settings: 'Réglages…',
    feedback: 'Envoyer un retour…',
    file: 'Fichier',
    add: 'Ajouter des morceaux…',
    info: 'Informations',
    reveal: 'Afficher dans le Finder',
    revealWin: "Afficher dans l'Explorateur",
    rename: 'Composer le nom du fichier…',
    findReplace: 'Rechercher et remplacer…',
    addAppleMusic: 'Ajouter à Apple Music',
    remove: 'Retirer de Surco',
    removeAll: 'Vider la liste',
    reopenLastSession: 'Rouvrir la dernière session',
    recorder: 'Enregistrer du son…',
    vinylLabel: 'Étiquette de vinyle…',
    splitSide: 'Séparer en morceaux…',
    newSession: 'Session automatique…',
    exportUsb: 'Exporter vers USB…',
    musicDuplicates: 'Doublons dans Apple Music…',
    processCurrent: 'Convertir le morceau',
    processAll: 'Tout convertir',
    tools: 'Outils',
    view: 'Présentation',
    palette: 'Palette de commandes',
    activity: 'Activité',
    backups: 'Sauvegardes',
    listWaves: 'Afficher les formes d’onde dans la liste',
    stackedWaves: 'Afficher les ondes empilées',
    listPositions: 'Afficher les numéros',
    railNames: 'Afficher le nom des sources',
    sidebar: 'Afficher la barre latérale',
    stats: 'Statistiques',
    tracks: 'Morceaux',
    analyzeQuality: 'Analyser la qualité',
    selectAllTracks: 'Sélectionner tous les morceaux',
    fillAll: 'Remplir depuis le nom du fichier, toute la liste…',
    fillMeasured: 'Remplir le BPM et la tonalité',
    reviewList: 'Vérifier les métadonnées…',
    trashSelected: 'Mettre la sélection à la corbeille…',
    search: 'Rechercher dans la liste des morceaux',
    play: 'Lecture / pause',
    prev: 'Morceau précédent',
    next: 'Morceau suivant',
    help: 'Aide',
    faq: 'Questions fréquentes',
    guide: "Guide d'utilisation",
    setupAssistant: 'Assistant de configuration…',
    website: 'Site web de Surco',
    aboutCredits:
      'Fait avec soin par Vicent Gozalbes\nvigosan@gmail.com\n\nMerci à @djotas et à toutes les personnes\nqui partagent idées et retours.\n\nÉtiquettes de vinyle en HarmonyOS Sans Fonts\n\ngetsurco.app',
    checkUpdates: 'Rechercher les mises à jour…',
    upToDate: 'Tu as déjà la dernière version de Surco.',
    updatesDevOnly: "Les mises à jour ne sont disponibles que dans l'app installée.",
    updatesFromStore:
      'Cette copie de Surco vient du Microsoft Store et se met à jour par celui-ci.',
    conflictExists: 'Un fichier du même nom existe déjà dans le dossier de destination.',
    conflictReserved:
      "Un autre morceau de cette conversion va être enregistré sous ce même nom et n'est pas encore écrit. Avec Écraser ou Conserver les deux, celui-ci est enregistré avec un numéro ajouté à son nom.",
    conflictOverwrite: 'Écraser',
    conflictKeepBoth: 'Conserver les deux',
    conflictSkip: 'Ignorer',
    conflictApplyRemaining: 'Appliquer au reste des conflits de cette conversion',
    appleMusicGone: "Le morceau n'est plus dans ta bibliothèque Apple Music.",
    engineQuitMessage: 'Engine DJ est ouvert',
    engineQuitDetail:
      'Surco doit le fermer pour écrire dans sa bibliothèque. Engine DJ sera fermé proprement ; tu pourras le rouvrir à la fin de la conversion.',
    engineQuitDetailUsb:
      "Surco doit le fermer pour exporter tes playlists sur la clé USB. Engine DJ sera fermé proprement et tu pourras le rouvrir une fois l'export sur la clé USB terminé.",
    engineQuitDetailRestore:
      'Surco doit le fermer pour restaurer ta bibliothèque. Engine DJ sera fermé proprement ; ne le rouvre pas avant que Surco ait fini la restauration.',
    engineQuitDetailRemoval:
      'Surco doit le fermer pour retirer de ses playlists les morceaux que tu supprimes. Engine DJ sera fermé proprement. Tu pourras le rouvrir quand Surco aura fini.',
    engineQuitConfirm: 'Fermer Engine DJ',
    engineQuitCancel: 'Annuler',
    engineOpenError: 'Ferme Engine DJ avant de convertir : sa bibliothèque est ouverte.',
    traktorQuitMessage: 'Traktor est ouvert',
    traktorQuitDetail:
      'Surco doit le fermer pour écrire dans collection.nml. Traktor sera fermé proprement et tu pourras le rouvrir tout de suite.',
    traktorQuitDetailRestore:
      'Surco doit le fermer pour restaurer collection.nml. Traktor sera fermé proprement ; ne le rouvre pas avant que Surco ait fini la restauration.',
    traktorQuitConfirm: 'Fermer Traktor',
    traktorQuitCancel: 'Annuler',
    traktorSyncBlocked:
      "La collection Traktor n'a pas été mise à jour : Traktor est encore ouvert.",
    rekordboxQuitMessage: 'rekordbox est ouvert',
    rekordboxQuitDetail:
      'Surco doit le fermer pour mettre à jour ta collection. rekordbox sera fermé proprement et tu pourras le rouvrir tout de suite.',
    rekordboxQuitDetailUsb:
      "Surco doit le fermer pour exporter tes playlists sur la clé USB. rekordbox sera fermé proprement et tu pourras le rouvrir une fois l'export sur la clé USB terminé.",
    rekordboxQuitDetailRestore:
      'Surco doit le fermer pour restaurer ta collection. rekordbox sera fermé proprement ; ne le rouvre pas avant que Surco ait fini la restauration.',
    rekordboxQuitConfirm: 'Fermer rekordbox',
    rekordboxQuitCancel: 'Annuler',
    virtualdjQuitMessage: 'VirtualDJ est ouvert',
    virtualdjQuitDetailRestore:
      'Surco ne ferme pas VirtualDJ à ta place. Ferme-le toi-même pour restaurer sa bibliothèque, et ne le rouvre pas avant que Surco ait fini de restaurer.',
    virtualdjQuitDetailDuplicates:
      'Surco ne ferme pas VirtualDJ à ta place. Ferme-le toi-même pour que les copies retirées passent à celles que tu gardes, et ne le rouvre pas avant que Surco ait fini.',
    virtualdjQuitDetailRemoval:
      'Surco ne ferme pas VirtualDJ à ta place. Ferme-le toi-même pour que les morceaux supprimés quittent sa bibliothèque, et ne le rouvre pas avant que Surco ait fini.',
    virtualdjQuitConfirm: 'Je l’ai fermé',
    virtualdjQuitCancel: 'Annuler',
    rekordboxSyncBlocked:
      "La collection rekordbox n'a pas été mise à jour : rekordbox est encore ouvert. Ferme-le et relance la conversion pour qu'il pointe vers le nouveau fichier.",
    engineSyncBlocked:
      "La bibliothèque Engine DJ n'a pas été mise à jour : Engine DJ est encore ouvert. Ferme-le et relance la conversion pour qu'il pointe vers le nouveau fichier.",
    quitBusyMessage: 'Des conversions sont en cours',
    quitBusyDetail:
      'Quitter maintenant arrête {n} conversions, et les morceaux en attente resteront non convertis.',
    quitBusyConfirm: 'Quitter quand même',
    quitBusyCancel: 'Continuer la conversion',
    quitUsbMessage: 'Un export sur clé USB est en cours',
    quitUsbDetail:
      "Si tu quittes maintenant, Surco s'arrête après le morceau en cours de copie, ou attend la fin de l'écriture de la base de données, puis se ferme.",
    quitUsbCancel: "Continuer l'export",
    quitRecordingMessage: 'Un enregistrement est en cours',
    quitRecordingDetail:
      "Si tu quittes maintenant, l'enregistrement s'arrête et ce qui est déjà enregistré est conservé.",
    quitRecordingCancel: "Continuer l'enregistrement",
    quitCuesMessage: 'Des cues ne sont pas enregistrés',
    quitCuesDetail:
      'Si tu quittes maintenant, les modifications de cues non enregistrées seront perdues.',
    quitCuesCancel: 'Revenir aux cues',
    quitPlayingMessage: 'Quitter Surco ?',
    quitPlayingConfirm: 'Quitter',
    quitPlayingCancel: "Continuer l'écoute",
    dialogConfigDir: 'Dossier de configuration',
    dialogPickTracks: 'Choisis des morceaux',
    dialogOutputDir: 'Dossier de sortie',
    dialogRecordingsDir: 'Dossier des enregistrements',
    dialogLostFiles: 'Dossier où chercher les fichiers',
    dialogEngineLibrary: 'Bibliothèque Engine DJ',
    dialogVirtualdjLibrary: 'Dossier VirtualDJ',
    dialogTraktorCollection: 'Collection Traktor',
    dialogRekordboxCollection: 'Collection rekordbox',
    dialogExportCover: 'Exporter la pochette',
    dialogExportRekordbox: 'Exporter vers rekordbox',
    dialogExportTraktor: 'Exporter vers Traktor',
    dialogExportSerato: 'Exporter vers Serato',
    dialogSaveQualityReport: 'Enregistrer le rapport de qualité',
    dialogSaveStats: 'Enregistrer tes statistiques',
    dialogStatsFileName: 'Mes statistiques Surco.png',
    dialogExportM3u: 'Exporter en M3U8',
    dialogExportSettings: 'Exporter la configuration',
    dialogImportSettings: 'Importer la configuration',
    dialogExportCueFlow: 'Exporter le flux',
    dialogImportCueFlow: 'Importer un flux',
    cueFlowFileType: 'Flux Surco',
  },
  'pt-BR': {
    settings: 'Ajustes…',
    feedback: 'Enviar feedback…',
    file: 'Arquivo',
    add: 'Adicionar faixas…',
    info: 'Informações',
    reveal: 'Mostrar no Finder',
    revealWin: 'Mostrar no Explorador de Arquivos',
    rename: 'Gerar nome do arquivo…',
    findReplace: 'Localizar e substituir…',
    addAppleMusic: 'Adicionar ao Apple Music',
    remove: 'Remover do Surco',
    removeAll: 'Limpar a lista',
    reopenLastSession: 'Reabrir a última sessão',
    recorder: 'Gravar…',
    vinylLabel: 'Etiqueta de vinil…',
    splitSide: 'Separar em faixas…',
    newSession: 'Sessão automática…',
    exportUsb: 'Exportar para USB…',
    musicDuplicates: 'Duplicatas no Apple Music…',
    processCurrent: 'Converter faixa',
    processAll: 'Converter tudo',
    tools: 'Ferramentas',
    view: 'Visualizar',
    palette: 'Paleta de comandos',
    activity: 'Atividade',
    backups: 'Cópias',
    listWaves: 'Mostrar ondas na lista',
    stackedWaves: 'Ondas empilhadas',
    listPositions: 'Mostrar números',
    railNames: 'Mostrar nomes das fontes',
    sidebar: 'Mostrar barra lateral',
    stats: 'Estatísticas',
    tracks: 'Faixas',
    analyzeQuality: 'Analisar qualidade',
    selectAllTracks: 'Selecionar todas as faixas',
    fillAll: 'Preencher a partir do nome do arquivo, lista inteira…',
    fillMeasured: 'Preencher BPM e tom',
    reviewList: 'Revisar metadados…',
    trashSelected: 'Mover a seleção para a lixeira…',
    search: 'Buscar na lista de faixas',
    play: 'Reproduzir / pausar',
    prev: 'Faixa anterior',
    next: 'Próxima faixa',
    help: 'Ajuda',
    faq: 'Perguntas frequentes',
    guide: 'Guia de uso',
    setupAssistant: 'Assistente de configuração…',
    website: 'Site do Surco',
    aboutCredits:
      'Feito com carinho por Vicent Gozalbes\nvigosan@gmail.com\n\nObrigado a @djotas e a todos que\ncompartilham ideias e feedback.\n\nEtiquetas de vinil com HarmonyOS Sans Fonts\n\ngetsurco.app',
    checkUpdates: 'Buscar atualizações…',
    upToDate: 'Você já tem a versão mais recente do Surco.',
    updatesDevOnly: 'As atualizações só estão disponíveis no app instalado.',
    updatesFromStore: 'Esta cópia do Surco vem da Microsoft Store e é atualizada por ela.',
    conflictExists: 'Já existe um arquivo com esse nome na pasta de destino.',
    conflictReserved:
      'Outra faixa desta conversão vai ser salva com esse mesmo nome e ainda não foi gravada. Com Sobrescrever ou Manter ambos, esta é salva com um número adicionado ao nome.',
    conflictOverwrite: 'Sobrescrever',
    conflictKeepBoth: 'Manter ambos',
    conflictSkip: 'Pular',
    conflictApplyRemaining: 'Aplicar aos demais conflitos desta conversão',
    appleMusicGone: 'A faixa não está mais na sua biblioteca do Apple Music.',
    engineQuitMessage: 'O Engine DJ está aberto',
    engineQuitDetail:
      'O Surco precisa fechá-lo para escrever na biblioteca dele. O Engine DJ será fechado com segurança; você pode reabri-lo quando a conversão terminar.',
    engineQuitDetailUsb:
      'O Surco precisa fechá-lo para exportar as suas playlists para o pendrive USB. O Engine DJ será fechado com segurança e você pode reabri-lo quando a exportação para o USB terminar.',
    engineQuitDetailRestore:
      'O Surco precisa fechá-lo para restaurar sua biblioteca. O Engine DJ será fechado com segurança; não o abra de novo até o Surco terminar de restaurar.',
    engineQuitDetailRemoval:
      'O Surco precisa fechá-lo para tirar das playlists dele as faixas que você apaga. O Engine DJ será fechado com segurança. Você pode reabri-lo quando o Surco terminar.',
    engineQuitConfirm: 'Fechar o Engine DJ',
    engineQuitCancel: 'Cancelar',
    engineOpenError: 'Feche o Engine DJ antes de converter: ele está com a biblioteca aberta.',
    traktorQuitMessage: 'O Traktor está aberto',
    traktorQuitDetail:
      'O Surco precisa fechá-lo para escrever no collection.nml. O Traktor será fechado com segurança e você pode reabri-lo em seguida.',
    traktorQuitDetailRestore:
      'O Surco precisa fechá-lo para restaurar o collection.nml. O Traktor será fechado com segurança; não o abra de novo até o Surco terminar de restaurar.',
    traktorQuitConfirm: 'Fechar o Traktor',
    traktorQuitCancel: 'Cancelar',
    traktorSyncBlocked: 'A coleção do Traktor não foi atualizada: o Traktor ainda está aberto.',
    rekordboxQuitMessage: 'O rekordbox está aberto',
    rekordboxQuitDetail:
      'O Surco precisa fechá-lo para atualizar a sua coleção. O rekordbox será fechado com segurança e você pode reabri-lo em seguida.',
    rekordboxQuitDetailUsb:
      'O Surco precisa fechá-lo para exportar as suas playlists para o pendrive USB. O rekordbox será fechado com segurança e você pode reabri-lo quando a exportação para o USB terminar.',
    rekordboxQuitDetailRestore:
      'O Surco precisa fechá-lo para restaurar sua coleção. O rekordbox será fechado com segurança; não o abra de novo até o Surco terminar de restaurar.',
    rekordboxQuitConfirm: 'Fechar o rekordbox',
    rekordboxQuitCancel: 'Cancelar',
    virtualdjQuitMessage: 'O VirtualDJ está aberto',
    virtualdjQuitDetailRestore:
      'O Surco não fecha o VirtualDJ por você. Feche-o você mesmo para restaurar a biblioteca dele e não o abra de novo até o Surco terminar de restaurar.',
    virtualdjQuitDetailDuplicates:
      'O Surco não fecha o VirtualDJ por você. Feche-o você mesmo para que as cópias removidas passem para as que você manteve e não o abra de novo até o Surco terminar.',
    virtualdjQuitDetailRemoval:
      'O Surco não fecha o VirtualDJ por você. Feche-o você mesmo para que as faixas apagadas saiam da biblioteca dele e não o abra de novo até o Surco terminar.',
    virtualdjQuitConfirm: 'Já fechei',
    virtualdjQuitCancel: 'Cancelar',
    rekordboxSyncBlocked:
      'A coleção do rekordbox não foi atualizada: o rekordbox ainda está aberto. Feche-o e converta de novo para que aponte para o arquivo novo.',
    engineSyncBlocked:
      'A biblioteca do Engine DJ não foi atualizada: o Engine DJ ainda está aberto. Feche-o e converta de novo para que aponte para o arquivo novo.',
    quitBusyMessage: 'Ainda há conversões em andamento',
    quitBusyDetail:
      'Sair agora interrompe {n} conversões, e as faixas na fila ficarão sem converter.',
    quitBusyConfirm: 'Sair mesmo assim',
    quitBusyCancel: 'Continuar convertendo',
    quitUsbMessage: 'Ainda há uma exportação para o USB em andamento',
    quitUsbDetail:
      'Se você sair agora, o Surco para depois da faixa que está copiando, ou espera terminar de gravar o banco de dados, e então fecha.',
    quitUsbCancel: 'Continuar exportando',
    quitRecordingMessage: 'Ainda há uma gravação em andamento',
    quitRecordingDetail: 'Se você sair agora, a gravação para e o que já foi gravado é salvo.',
    quitRecordingCancel: 'Continuar gravando',
    quitCuesMessage: 'Há cues não salvos',
    quitCuesDetail: 'Se você sair agora, as alterações de cues não salvas serão perdidas.',
    quitCuesCancel: 'Voltar aos cues',
    quitPlayingMessage: 'Sair do Surco?',
    quitPlayingConfirm: 'Sair',
    quitPlayingCancel: 'Continuar ouvindo',
    dialogConfigDir: 'Pasta de configuração',
    dialogPickTracks: 'Escolha faixas',
    dialogOutputDir: 'Pasta de saída',
    dialogRecordingsDir: 'Pasta das gravações',
    dialogLostFiles: 'Pasta onde procurar os arquivos',
    dialogEngineLibrary: 'Biblioteca do Engine DJ',
    dialogVirtualdjLibrary: 'Pasta do VirtualDJ',
    dialogTraktorCollection: 'Coleção do Traktor',
    dialogRekordboxCollection: 'Coleção do rekordbox',
    dialogExportCover: 'Exportar a capa',
    dialogExportRekordbox: 'Exportar para o rekordbox',
    dialogExportTraktor: 'Exportar para o Traktor',
    dialogExportSerato: 'Exportar para o Serato',
    dialogSaveQualityReport: 'Salvar o relatório de qualidade',
    dialogSaveStats: 'Salvar suas estatísticas',
    dialogStatsFileName: 'Minhas estatísticas do Surco.png',
    dialogExportM3u: 'Exportar para M3U8',
    dialogExportSettings: 'Exportar a configuração',
    dialogImportSettings: 'Importar a configuração',
    dialogExportCueFlow: 'Exportar o fluxo',
    dialogImportCueFlow: 'Importar um fluxo',
    cueFlowFileType: 'Fluxo do Surco',
  },
}

// Mirrors the renderer's baseLocale mapping (i18n/locale.ts): regional variants
// collapse onto a shipped language, Portuguese always lands on pt-BR, and anything
// not shipped falls back to English.
const MENU_PREFIXES: [string, MenuLang][] = [
  ['es', 'es'],
  ['de', 'de'],
  ['fr', 'fr'],
  ['pt', 'pt-BR'],
  ['ja', 'ja'],
  ['ca', 'ca'],
  ['it', 'it'],
]
export function pickMenuLang(locale: string): MenuLang {
  const tag = locale.toLowerCase()
  for (const [prefix, lang] of MENU_PREFIXES) if (tag.startsWith(prefix)) return lang
  return 'en'
}

export type MenuT = ReturnType<typeof createMenuT>

export function createMenuT(locale: string): (key: keyof MenuStrings) => string {
  const lang = pickMenuLang(locale)
  return (key) => strings[lang][key]
}

// The effective locale for the native menu and dialogs: a pinned language (Settings)
// wins over the OS, matching resolveLocale's contract for the renderer UI
// (i18n/locale.ts) — a user who sets Surco to Spanish expects the menu bar and
// native dialogs (conflict prompts, Engine DJ quit, updater messages) to follow,
// not stay on whatever language macOS itself is running in.
export function resolveMenuLocale(pref: 'system' | MenuLang, systemLocale: string): string {
  return pref === 'system' ? systemLocale : pref
}
