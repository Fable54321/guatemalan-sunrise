export function formatGuatemalaPhone(value: string | null | undefined) {
  let digits = value?.replace(/\D/g, "") ?? ""
  if (digits.startsWith("00")) digits = digits.slice(2)
  if (digits.startsWith("502")) digits = digits.slice(3)

  const nationalNumber = digits.slice(0, 8)
  if (!nationalNumber) return ""
  if (nationalNumber.length <= 4) return nationalNumber
  if (nationalNumber.length < 8) {
    return `${nationalNumber.slice(0, 4)} ${nationalNumber.slice(4)}`
  }
  return `+502 ${nationalNumber.slice(0, 4)} ${nationalNumber.slice(4)}`
}

export const isValidGuatemalaPhone = (value: string) =>
  /^\+502 \d{4} \d{4}$/.test(formatGuatemalaPhone(value))
