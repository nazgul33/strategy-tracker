const digits = (text: string) => text.replace(/[\s-]/g, '')

/** A stored number of 10 digits is `acno` plus `asno`; one of 8 digits is `acno`; anything else, or an empty `acno`, does not match. */
export function accountNumberMatches(stored: string, acno: string, asno: string): boolean {
  const have = digits(stored)
  const number = digits(acno)
  if (number === '') return false
  if (have.length === 8) return have === number
  if (have.length === 10) return have === `${number}${digits(asno)}`
  return false
}
