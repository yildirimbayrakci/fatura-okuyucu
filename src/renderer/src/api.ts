import type { AppApi } from '../../shared/api'

declare global {
  /** package.json sürümü (derleme sırasında gömülür) */
  const __APP_VERSION__: string

  interface Window {
    api: AppApi
  }
}

export const api: AppApi = window.api
