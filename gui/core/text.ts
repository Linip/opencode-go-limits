/** Removes ANSI escape sequences and control characters from external text. */
export function stripControlChars(value: string): string {
  return value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
}

export function sanitizeDisplayText(value: string, maxLength?: number): string {
  const cleaned = stripControlChars(value).replace(/\s+/g, " ").trim()
  if (!maxLength || cleaned.length <= maxLength) return cleaned
  return `${cleaned.slice(0, Math.max(0, maxLength - 3))}...`
}

export function looksLikeHtml(value: string): boolean {
  const trimmed = value.trimStart()
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)
}
