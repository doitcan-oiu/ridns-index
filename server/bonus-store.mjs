import { DatabaseSync } from 'node:sqlite'

export class Problem extends Error {
  constructor(status, zh, en, code) {
    super(zh)
    this.status = status
    this.en = en
    this.code = code
  }
}

export const positive = value => Number.isSafeInteger(value) && value > 0
const now = () => Math.floor(Date.now() / 1000)
const open = (row, time) => row.enabled && row.starts_at <= time && (!row.ends_at || row.ends_at > time)
const invalid = () => new Problem(400, '请检查活动名称、套餐、数量和领取时间。', 'Check the campaign name, plan, stock and dates.')

export function parseInput(body) {
  const { title, description, plan_id, stock, starts_at, ends_at, enabled } = body
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 60 ||
    typeof description !== 'string' || description.trim().length > 240 ||
    !positive(plan_id) || !positive(stock) || stock > 1_000_000 || typeof enabled !== 'boolean' ||
    ![starts_at, ends_at].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799) ||
    (ends_at && ends_at <= starts_at)) throw invalid()
  return { title: title.trim(), description: description.trim(), plan_id, stock, starts_at, ends_at, enabled }
}

export function openStore(path) {
  const db = new DatabaseSync(path, { timeout: 5000 })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS bonus_campaigns (
      id INTEGER PRIMARY KEY, plan_id INTEGER UNIQUE NOT NULL, plan TEXT NOT NULL,
      title TEXT NOT NULL, description TEXT NOT NULL, stock INTEGER NOT NULL CHECK (stock > 0),
      starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, enabled INTEGER NOT NULL,
      updated_by INTEGER NOT NULL, updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS bonus_claims (
      campaign_id INTEGER NOT NULL REFERENCES bonus_campaigns(id), user_id INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','claimed')),
      created_at INTEGER NOT NULL, confirmed_at INTEGER,
      PRIMARY KEY (campaign_id, user_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS bonus_claims_pending ON bonus_claims(user_id) WHERE status='pending';
  `)

  // No asynchronous work inside the lock. A committed pending row owns one grant.
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const summary = `SELECT c.id, c.plan_id, c.plan, c.title, c.description, c.stock, c.starts_at, c.ends_at, c.enabled,
    count(*) FILTER (WHERE status='claimed') AS claimed, count(*) FILTER (WHERE status='pending') AS pending
    FROM bonus_campaigns c LEFT JOIN bonus_claims r ON c.id=r.campaign_id`
  const selectAll = db.prepare(summary + ' GROUP BY c.id ORDER BY c.id DESC')
  const selectOne = db.prepare(summary + ' WHERE c.id=? GROUP BY c.id')
  const hydrate = row => ({ ...row, enabled: !!row.enabled, plan: JSON.parse(row.plan) })
  function campaign(id) {
    const row = selectOne.get(id)
    if (!row) throw new Problem(404, '活动不存在。', 'Campaign not found.')
    return hydrate(row)
  }

  function save(id, input, plan, actor) {
    return transaction(() => {
      const { title, description, stock, starts_at, ends_at, enabled, plan_id } = input
      const fields = [title, description, stock, starts_at, ends_at, Number(enabled), actor, now()]
      if (id) {
        const existing = campaign(id)
        if (existing.plan_id !== plan_id) throw new Problem(409, '不能更换已绑定的套餐。', 'The linked plan cannot be changed.')
        if (stock < existing.claimed + existing.pending) throw new Problem(409, '数量不能低于已发放和处理中的总数。', 'Stock cannot be lower than issued and pending claims.')
        db.prepare(`UPDATE bonus_campaigns SET title=?, description=?, stock=?, starts_at=?, ends_at=?,
          enabled=?, updated_by=?, updated_at=? WHERE id=?`).run(...fields, id)
      } else {
        const result = db.prepare(`INSERT INTO bonus_campaigns
          (title, description, stock, starts_at, ends_at, enabled, updated_by, updated_at, plan_id, plan)
          VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(plan_id) DO NOTHING`).run(...fields, plan_id, JSON.stringify(plan))
        if (!result.changes) throw new Problem(409, '该套餐已关联其他活动。', 'This plan is already assigned to a campaign.')
      }
    })
  }

  const getClaim = db.prepare('SELECT status FROM bonus_claims WHERE campaign_id=? AND user_id=?')
  const confirm = db.prepare("UPDATE bonus_claims SET status='claimed', confirmed_at=? WHERE campaign_id=? AND user_id=? AND status='pending'")
  const pending = db.prepare(`SELECT campaign_id, plan_id FROM bonus_claims JOIN bonus_campaigns ON id=campaign_id
    WHERE user_id=? AND status='pending'`)
  function check(id, uid) {
    const item = campaign(id)
    const claim = getClaim.get(id, uid)?.status
    if (!claim) {
      if (!open(item, now())) throw new Problem(409, '当前不在活动领取时间内。', 'This campaign is closed.')
      if (item.claimed + item.pending >= item.stock) throw new Problem(409, '赠金券已领完。', 'All grants have been claimed.')
    }
    return { item, claim }
  }

  return {
    close: () => db.close(),
    campaigns: () => selectAll.all().map(hydrate),
    campaign, save, check,
    offers(uid, configured) {
      const campaigns = []
      const plan_ids = []
      const time = now()
      for (const row of selectAll.all()) {
        plan_ids.push(row.plan_id)
        if (!configured) continue
        const claim = getClaim.get(row.id, uid)?.status ?? null
        if (!open(row, time) && !claim) continue
        const { pending, claimed, ...item } = hydrate(row)
        campaigns.push({ ...item, claim, remaining: item.stock - pending - claimed })
      }
      return { configured, plan_ids, campaigns }
    },
    reserve(id, uid, alreadyIssued) {
      return transaction(() => {
        // Repeat the checks after upstream reads to catch a pause, a sellout or a concurrent claim.
        const { claim } = check(id, uid)
        if (claim) return claim
        db.prepare("INSERT INTO bonus_claims (campaign_id,user_id,status,created_at) VALUES (?,?,'pending',?)").run(id, uid, now())
        if (!alreadyIssued) return 'reserved'
        confirm.run(now(), id, uid)
        return 'claimed'
      })
    },
    pendingFor: uid => pending.all(uid),
    confirm(id, uid) { confirm.run(now(), id, uid) },
    release(id, uid) {
      db.prepare("DELETE FROM bonus_claims WHERE campaign_id=? AND user_id=? AND status='pending'").run(id, uid)
    },
  }
}
