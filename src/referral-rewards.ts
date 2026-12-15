import type { LogEntry } from './types'

export const inviterRewardKey = 'Bonus for inviting a user {{quota}}'

// New API records the already formatted amount in the system message,
// not the log's numeric quota. A signup bonus has a different message key.
export function referralRewards(rows: LogEntry[]): { createdAt: number; amount: string }[] {
  const rewards: { createdAt: number; amount: string }[] = []
  for (const row of rows) {
    if (row?.type !== 4 || typeof row.other !== 'string') continue
    const createdAt = row.created_at
    // Require Unix seconds through year 9999, excluding millisecond timestamps.
    if (!Number.isSafeInteger(createdAt) || createdAt <= 0 || createdAt > 253402300799) continue
    let parts: unknown
    try { parts = JSON.parse(row.other)?.content_parts } catch { continue }
    if (!Array.isArray(parts)) continue
    const quota = parts.find(part => part?.key === inviterRewardKey)?.params?.quota
    if (typeof quota !== 'string') continue
    const amount = quota.trim()
    if (/^[^\d<>+\-\r\n]*\d+(?:\.\d+)?$/.test(amount)) rewards.push({ createdAt, amount })
  }
  return rewards
}
