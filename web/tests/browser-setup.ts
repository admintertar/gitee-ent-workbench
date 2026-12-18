import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

// 每个用例从空的浏览器状态开始，避免缓存和回调地址影响引导流程。
beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

// 先卸载视图，再恢复计时器和全局对象。
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
