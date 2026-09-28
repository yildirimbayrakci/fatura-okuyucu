import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SUMMARY, loadSummary, normalizeSummary, saveSummary, toggleSummary } from '../src/renderer/src/summaryCards'

describe('özet kartları seçimi', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('kayıt yoksa ya da bozuksa varsayılan dört kart', () => {
    expect(normalizeSummary(null)).toEqual(DEFAULT_SUMMARY)
    expect(normalizeSummary('x')).toEqual(DEFAULT_SUMMARY)
    expect(normalizeSummary([])).toEqual(DEFAULT_SUMMARY)
  })

  it('bilinmeyen ve tekrarlananlar atılır, eksik varsayılanlardan tamamlanır, fazlası kesilir', () => {
    expect(normalizeSummary(['stopaj', 'yok', 'stopaj', 'babs'])).toEqual(['stopaj', 'babs', 'sales', 'purchases'])
    expect(normalizeSummary(['questions', 'babs', 'stopaj', 'withholding', 'sales'])).toEqual(['questions', 'babs', 'stopaj', 'withholding'])
    // varsayılanların hepsi seçiliyse diğerlerinden tamamlanır
    expect(normalizeSummary(['sales', 'purchases', 'vatDiff'])).toEqual(['sales', 'purchases', 'vatDiff', 'progress'])
  })

  it('seç / çıkar: dördü doluysa sonuncunun yerine geçer', () => {
    expect(toggleSummary(['sales', 'purchases', 'vatDiff', 'progress'], 'vatDiff')).toEqual(['sales', 'purchases', 'progress'])
    expect(toggleSummary(['sales', 'purchases', 'progress'], 'babs')).toEqual(['sales', 'purchases', 'progress', 'babs'])
    expect(toggleSummary(['sales', 'purchases', 'vatDiff', 'progress'], 'stopaj')).toEqual(['sales', 'purchases', 'vatDiff', 'stopaj'])
  })

  it('localStorage: kaydedilir, okunamazsa varsayılan', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
    saveSummary(['babs', 'questions', 'sales', 'stopaj'])
    expect(loadSummary()).toEqual(['babs', 'questions', 'sales', 'stopaj'])
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('engelli')
      },
      setItem: () => undefined,
    })
    expect(loadSummary()).toEqual(DEFAULT_SUMMARY)
  })
})
