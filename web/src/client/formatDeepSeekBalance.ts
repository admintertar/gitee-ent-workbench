import type { AccountWallet } from '@deepseek-ai/dsh-deepseek-account/types'

/** Format Platform wallet values using the precision rules from DSH's account page. */
export function formatBalance(wallet: AccountWallet): string {
  const symbol = wallet.currency === 'CNY' ? '¥' : '$'
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(wallet.balance)
  if (match === null) return symbol + '0.00'
  const [, sign, integer, fraction = ''] = match
  const cents = fraction.padEnd(2, '0').slice(0, 2)
  const amount = BigInt(integer) * 100n + BigInt(cents || '0')
  const belowCent = amount === 0n && /[1-9]/.test(fraction)
  if (sign === '-' && (amount === 0n || belowCent)) return '-' + symbol + '0.01'
  if (sign !== '-' && amount === 0n && belowCent) return '<' + symbol + '0.01'
  const formatted = groupInteger(integer) + '.' + cents
  return sign === '-' ? '-' + symbol + formatted : symbol + formatted
}

function groupInteger(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
