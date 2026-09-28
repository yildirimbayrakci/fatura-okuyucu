// Renderer'a güvenli API (contextIsolation + sandbox).

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC, type AppApi } from '../shared/api'

const api: AppApi = {
  loadDb: () => ipcRenderer.invoke(IPC.loadDb),
  saveDb: (db) => ipcRenderer.invoke(IPC.saveDb, db),
  saveChanges: (changes) => ipcRenderer.invoke(IPC.saveChanges, changes),
  storageInfo: () => ipcRenderer.invoke(IPC.storageInfo),
  backupNow: () => ipcRenderer.invoke(IPC.backupNow),
  listBackups: () => ipcRenderer.invoke(IPC.listBackups),
  restoreBackup: (name) => ipcRenderer.invoke(IPC.restoreBackup, name),
  onFlushRequest: (cb) => {
    ipcRenderer.on(IPC.flushRequest, () => cb())
  },
  flushDone: () => ipcRenderer.send(IPC.flushDone),
  archiveInfo: () => ipcRenderer.invoke(IPC.archiveInfo),
  archiveApply: (actions) => ipcRenderer.invoke(IPC.archiveApply, actions),
  archiveTrash: (items) => ipcRenderer.invoke(IPC.archiveTrash, items),
  archiveLocate: (want) => ipcRenderer.invoke(IPC.archiveLocate, want),
  archiveProbe: (paths) => ipcRenderer.invoke(IPC.archiveProbe, paths),
  archiveList: () => ipcRenderer.invoke(IPC.archiveList),
  archiveHash: (path) => ipcRenderer.invoke(IPC.archiveHash, path),
  copyFilesTo: (paths) => ipcRenderer.invoke(IPC.copyFilesTo, paths),
  startDrag: (paths) => ipcRenderer.send(IPC.startDrag, paths),
  inboxStart: (clients) => ipcRenderer.invoke(IPC.inboxStart, clients),
  inboxStop: () => ipcRenderer.invoke(IPC.inboxStop),
  inboxSetAside: (path, label) => ipcRenderer.invoke(IPC.inboxSetAside, path, label),
  inboxOpen: (folder) => ipcRenderer.invoke(IPC.inboxOpen, folder),
  onInboxFile: (cb) => {
    ipcRenderer.on(IPC.inboxFile, (_e, path: string, clientId?: string) => cb(path, clientId))
  },
  pickFiles: () => ipcRenderer.invoke(IPC.pickFiles),
  pickFolder: () => ipcRenderer.invoke(IPC.pickFolder),
  expandPaths: (paths) => ipcRenderer.invoke(IPC.expandPaths, paths),
  readFile: (path) => ipcRenderer.invoke(IPC.readFile, path),
  ocrImage: (path) => ipcRenderer.invoke(IPC.ocrImage, path),
  ocrRegions: (path, regions) => ipcRenderer.invoke(IPC.ocrRegions, path, regions),
  ocrStamp: (path, region) => ipcRenderer.invoke(IPC.ocrStamp, path, region),
  phoneStart: (clients, defaultClientId, opts) => ipcRenderer.invoke(IPC.phoneStart, clients, defaultClientId, opts),
  phoneStop: () => ipcRenderer.invoke(IPC.phoneStop),
  phoneStatus: () => ipcRenderer.invoke(IPC.phoneStatus),
  onPhoneFile: (cb) => {
    ipcRenderer.on(IPC.phoneFile, (_e, path: string, clientId?: string) => cb(path, clientId))
  },
  copyText: (text) => ipcRenderer.invoke(IPC.copyText, text),
  fixFocus: () => ipcRenderer.invoke(IPC.fixFocus),
  openPath: (path) => ipcRenderer.invoke(IPC.openPath, path),
  showInFolder: (path) => ipcRenderer.invoke(IPC.showInFolder, path),
  exportExcel: (payload, suggestedName, targetPath) => ipcRenderer.invoke(IPC.exportExcel, payload, suggestedName, targetPath),
  exportReport: (payload, suggestedName, targetPath) => ipcRenderer.invoke(IPC.exportReport, payload, suggestedName, targetPath),
  setTheme: (theme) => ipcRenderer.invoke(IPC.setTheme, theme),
  pickClientSheet: () => ipcRenderer.invoke(IPC.pickClientSheet),
  openSheet: (path) => ipcRenderer.invoke(IPC.openSheet, path),
  saveSheet: (spec, suggestedName, targetPath) => ipcRenderer.invoke(IPC.saveSheet, spec, suggestedName, targetPath),
  exportBackup: (db) => ipcRenderer.invoke(IPC.exportBackup, db),
  importBackup: () => ipcRenderer.invoke(IPC.importBackup),
  portalOpen: (req) => ipcRenderer.invoke(IPC.portalOpen, req),
  portalSetPassword: (accountId, password) => ipcRenderer.invoke(IPC.portalSetPassword, accountId, password),
  portalPasswordStatus: (accountIds) => ipcRenderer.invoke(IPC.portalPasswordStatus, accountIds),
  portalForget: (accountId) => ipcRenderer.invoke(IPC.portalForget, accountId),
  portalShow: (accountId, bounds, focus) => ipcRenderer.invoke(IPC.portalShow, accountId, bounds, focus),
  portalHide: (accountId) => ipcRenderer.invoke(IPC.portalHide, accountId),
  portalSnapshot: (accountId) => ipcRenderer.invoke(IPC.portalSnapshot, accountId),
  portalNav: (accountId, action) => ipcRenderer.invoke(IPC.portalNav, accountId, action),
  onPortalState: (cb) => {
    ipcRenderer.on(IPC.portalState, (_e, s) => cb(s))
  },
  onPortalDownload: (cb) => {
    ipcRenderer.on(IPC.portalDownload, (_e, d) => cb(d))
  },
  onShortcut: (cb) => {
    ipcRenderer.on(IPC.shortcut, (_e, s) => cb(s))
  },
  updateCheck: () => ipcRenderer.invoke(IPC.updateCheck),
  updateStatus: () => ipcRenderer.invoke(IPC.updateStatus),
  onUpdateStatus: (cb) => {
    ipcRenderer.on(IPC.updateEvent, (_e, s) => cb(s))
  },
  updateInstall: () => ipcRenderer.invoke(IPC.updateInstall),
  openReleasesPage: () => ipcRenderer.invoke(IPC.openReleasesPage),
  appInfo: () => ipcRenderer.invoke(IPC.appInfo),
  openDataFolder: () => ipcRenderer.invoke(IPC.openDataFolder),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  selfTestConfig: () => ipcRenderer.invoke(IPC.selfTestConfig),
  selfTestShot: (name) => ipcRenderer.invoke(IPC.selfTestShot, name),
  selfTestDone: (summary) => ipcRenderer.invoke(IPC.selfTestDone, summary),
  selfTestPortalProbe: (accountId) => ipcRenderer.invoke(IPC.selfTestPortalProbe, accountId),
  selfTestInboxDrop: (source, folder) => ipcRenderer.invoke(IPC.selfTestInboxDrop, source, folder),
}

contextBridge.exposeInMainWorld('api', api)
