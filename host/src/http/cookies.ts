/** Cookie parsing and response helpers shared by auth routes. */
import type { ServerResponse } from 'node:http'

/** Keep cookie parsing and serialization consistent across Web and Desktop auth flows. */

/** 只按首个等号分隔，值中可能含有填充字符。 */
export function parseCookies(header = ''): Record<string, string> {
  return Object.fromEntries(header.split(';').flatMap((part) => {
    const separator = part.indexOf('=')
    if (separator < 0) return []
    const name = part.slice(0, separator).trim()
    if (!name) return []
    return [[name, part.slice(separator + 1).trim()]]
  }))
}

/** Host 以毫秒计时，Cookie Max-Age 使用秒。 */
export function setCookie(response: ServerResponse, name: string, value: string, path: string, maxAge: number, secure: boolean): void {
  response.setHeader('Set-Cookie', `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${String(Math.floor(maxAge / 1000))}${secure ? '; Secure' : ''}`)
}

export function clearCookie(name: string, path: string, secure: boolean): string {
  return `${name}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure ? '; Secure' : ''}`
}
