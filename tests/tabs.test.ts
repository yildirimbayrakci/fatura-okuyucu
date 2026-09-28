import { afterEach, describe, expect, it, vi } from 'vitest'
import { clientTabId, closeGroup, closeTab, cycleTab, HOME_TAB, loadTabs, moveTab, newTab, openTab, pageTabId, tabClient, tabPage, type TabsState } from '../src/renderer/src/tabs'

const state = (ids: string[], active = ids[0]): TabsState => ({ tabs: ids.map(newTab), active })
const ids = (s: TabsState) => s.tabs.map((t) => t.id)

describe('sekmeler', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sekme kimliği sayfa ya da mükellef', () => {
    expect(tabPage(pageTabId('settings'))).toBe('settings')
    expect(tabClient(clientTabId('m1'))).toBe('m1')
    expect(tabPage('page:yok')).toBeNull()
    expect(newTab(clientTabId('m1')).filters.client).toBe('m1')
    expect(newTab(pageTabId('invoices')).filters.client).toBe('all')
  })

  it('yeni sekme etkin sekmenin sağına açılır, açık olana geçilir', () => {
    const s = state([HOME_TAB, 'client:a', 'client:b'], 'client:a')
    const opened = openTab(s, pageTabId('clients'))
    expect(ids(opened)).toEqual([HOME_TAB, 'client:a', 'page:clients', 'client:b'])
    expect(opened.active).toBe('page:clients')
    const again = openTab(opened, 'client:b', () => ({ section: 'report' }))
    expect(ids(again)).toEqual(ids(opened))
    expect(again.active).toBe('client:b')
    expect(again.tabs.find((t) => t.id === 'client:b')?.section).toBe('report')
  })

  it('kapatılan etkin sekmenin yerine sağındaki, yoksa solundaki; son sekme kapanınca Pano', () => {
    const s = state(['client:a', 'client:b', 'client:c'], 'client:b')
    expect(closeTab(s, 'client:b').active).toBe('client:c')
    expect(closeTab({ ...s, active: 'client:c' }, 'client:c').active).toBe('client:b')
    expect(closeTab(s, 'client:a').active).toBe('client:b')
    const last = closeTab(state(['client:a']), 'client:a')
    expect(ids(last)).toEqual([HOME_TAB])
    expect(last.active).toBe(HOME_TAB)
  })

  it('sürükleyerek sıralama ve Ctrl+Tab ile dolaşma', () => {
    const s = state(['a', 'b', 'c'].map(clientTabId), 'client:c')
    expect(ids(moveTab(s, 'client:c', 'client:a'))).toEqual(['client:c', 'client:a', 'client:b'])
    expect(ids(moveTab(s, 'client:a', 'client:c'))).toEqual(['client:b', 'client:c', 'client:a'])
    expect(cycleTab(s, 1).active).toBe('client:a')
    expect(cycleTab(s, -1).active).toBe('client:b')
  })

  it('sağ tık menüsü: diğerleri, sağdakiler, mükellef sekmeleri, hepsi', () => {
    const s = state([HOME_TAB, 'client:a', 'page:clients', 'client:b'], 'client:b')
    const others = closeGroup(s, 'others', 'client:a')
    expect(ids(others)).toEqual(['client:a'])
    expect(others.active).toBe('client:a')
    const right = closeGroup(s, 'right', 'client:a')
    expect(ids(right)).toEqual([HOME_TAB, 'client:a'])
    expect(right.active).toBe('client:a')
    const clients = closeGroup(s, 'clients', 'client:a')
    expect(ids(clients)).toEqual([HOME_TAB, 'page:clients'])
    expect(clients.active).toBe('page:clients')
    expect(closeGroup(state([HOME_TAB, 'client:a'], HOME_TAB), 'clients', 'client:a').active).toBe(HOME_TAB)
    const all = closeGroup(s, 'all', 'client:a')
    expect(ids(all)).toEqual([HOME_TAB])
    expect(all.active).toBe(HOME_TAB)
  })

  it('kayıtlı sekmeler okunur; eski sürümün mükellef sekmeleri Pano ile birlikte açılır', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
    store.set('aphos.clientTabs', JSON.stringify(['m1', 'm2']))
    const migrated = loadTabs()
    expect(ids(migrated)).toEqual([HOME_TAB, 'client:m1', 'client:m2'])
    expect(migrated.active).toBe(HOME_TAB)
    store.set('aphos.tabs', JSON.stringify({ ids: ['client:m2', 'page:yok', 'page:settings', 'client:m2'], active: 'page:settings' }))
    const saved = loadTabs()
    expect(ids(saved)).toEqual(['client:m2', 'page:settings'])
    expect(saved.active).toBe('page:settings')
  })
})
