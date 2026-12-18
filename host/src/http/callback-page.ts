/** OAuth completion pages for browser and Desktop return flows. */
import type { ServerResponse } from 'node:http'
import { DESKTOP_COMPLETE_URI } from '../config.ts'

/** Render a minimal OAuth completion page with the correct Web or Desktop return target. */

/** Desktop 返回应用链接，Web 返回授权发起页面。 */
export function sendCallbackLanding(
  response: ServerResponse,
  location: '/?gitee-ent-workbench=oauth-success' | '/?gitee-ent-workbench=oauth-failed',
  cookies: string[] = [],
  desktop = false,
  webOrigin = '',
): void {
  // Commit a local Web document instead of an HTTP 303 redirect so its follow-up
  // navigation starts with `Sec-Fetch-Site: same-origin` rather than retaining
  // `cross-site` across the gitee.com redirect chain.
  const succeeded = location.endsWith('oauth-success')
  const destination = desktop ? DESKTOP_COMPLETE_URI : new URL(location, webOrigin).toString()
  const navigation = desktop ? '' : `<meta http-equiv="refresh" content="0;url=${destination}">`
  const returnLink = desktop ? '点击返回 DSH 桌面端' : '如果未自动跳转请点击此处'
  const title = desktop
    ? succeeded ? '正在返回 DSH 桌面端…' : 'Gitee 授权未完成'
    : '正在返回 Gitee 工作台…'
  const message = desktop ? succeeded ? '授权已完成' : '授权未能完成' : '正在返回 Gitee 工作台'
  const redirectScript = desktop ? '' : `<script>window.location.replace(${JSON.stringify(destination)})</script>`
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  ${navigation}
  <title>${title}</title>
</head>
<body>
  <p>${message}，<a href="${destination}">${returnLink}</a>。</p>
  ${redirectScript}
</body>
</html>`
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; base-uri 'self'",
    ...(cookies.length > 0 ? { 'Set-Cookie': cookies } : {}),
  })
  response.end(html)
}
