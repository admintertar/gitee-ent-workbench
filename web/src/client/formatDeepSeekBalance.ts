import type { AccountWallet } from '@deepseek-ai/dsh-deepseek-account/types'

/** Format Platform wallet values using the precision rules from DSH's account page. */
export function formatBalance(wallet: AccountWallet): string {
  const symbol = wallet.currency === 'CNY' ? '¥' : '$'
  const value = parseDecimal(wallet.balance)
  if (value === undefined || value.zero) return `${symbol}0.00`

  const belowCent = value.integer === '0' && value.fraction.padEnd(2, '0').slice(0, 2) === '00'
  if (value.negative) return `-${symbol}${belowCent ? '0.01' : formatAmount(value.integer, value.fraction, true)}`
  if (belowCent) return `<${symbol}0.01`
  return `${symbol}${formatAmount(value.integer, value.fraction)}`
}

function parseDecimal(value: string): { negative: boolean; zero: boolean; integer: string; fraction: string } | undefined {
  const match = /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(value)
  if (match === null) return undefined
  const integer = match[2] ?? '0'
  const fraction = match[3] ?? match[4] ?? ''
  const exponent = Number(match[5] ?? 0)
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 10_000) return undefined

  const rawDigits = integer + fraction
  let decimalPosition = integer.length + exponent
  const digits = rawDigits.replace(/^0+/, '')
  decimalPosition -= rawDigits.length - digits.length
  if (digits.length === 0) return { negative: false, zero: true, integer: '0', fraction: '00' }

  if (decimalPosition <= 0) {
    return { negative: match[1] === '-', zero: false, integer: '0', fraction: '0'.repeat(-decimalPosition) + digits }
  }
  if (decimalPosition >= digits.length) {
    return { negative: match[1] === '-', zero: false, integer: digits + '0'.repeat(decimalPosition - digits.length), fraction: '' }
  }
  return {
    negative: match[1] === '-',
    zero: false,
    integer: digits.slice(0, decimalPosition),
    fraction: digits.slice(decimalPosition),
  }
}

function formatAmount(integer: string, fraction: string, roundHalfUp = false): string {
  let displayedInteger = integer
  let cents = fraction.padEnd(2, '0').slice(0, 2)
  if (roundHalfUp && (fraction[2] ?? '0') >= '5') {
    const roundedCents = Number(cents) + 1
    if (roundedCents === 100) {
      displayedInteger = incrementInteger(displayedInteger)
      cents = '00'
    } else {
      cents = String(roundedCents).padStart(2, '0')
    }
  }
  const groupedInteger = displayedInteger.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${groupedInteger}.${cents}`
}

function incrementInteger(value: string): string {
  const digits = value.split('')
  for (let index = digits.length - 1; index >= 0; index--) {
    if (digits[index] !== '9') {
      digits[index] = String(Number(digits[index]) + 1)
      return digits.join('')
    }
    digits[index] = '0'
  }
  return `1${digits.join('')}`
}
