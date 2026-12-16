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
const invalid = () => new Problem(400, '请检查活动名称、套餐、人数、限领次数和领取时间。', 'Check the campaign name, plan, participants, claim limit and dates.')

export function parseInput(body, previous) {
  const { title, description, plan_id, stock, max_claims_per_user = previous?.max_claims_per_user ?? 1, starts_at, ends_at, enabled } = body
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 60 ||
    typeof description !== 'string' || description.trim().length > 240 ||
    !positive(plan_id) || !positive(stock) || stock > 1_000_000 || typeof enabled !== 'boolean' ||
    !positive(max_claims_per_user) || max_claims_per_user > 1_000_000 ||
    ![starts_at, ends_at].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799) ||
    (ends_at && ends_at <= starts_at)) throw invalid()
  return { title: title.trim(), description: description.trim(), plan_id, stock, max_claims_per_user, starts_at, ends_at, enabled }
}

export function openStore(path) {
  const db = new DatabaseSync(path, { timeout: 5000 })
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')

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

  transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bonus_campaigns (
        id INTEGER PRIMARY KEY, plan_id INTEGER UNIQUE NOT NULL, plan TEXT NOT NULL,
        title TEXT NOT NULL, description TEXT NOT NULL, stock INTEGER NOT NULL CHECK (stock > 0),
        max_claims_per_user INTEGER NOT NULL DEFAULT 1 CHECK (max_claims_per_user > 0),
        starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, enabled INTEGER NOT NULL,
        updated_by INTEGER NOT NULL, updated_at INTEGER NOT NULL
      ) STRICT;
    `)
    // Existing campaigns allowed one claim per account, so their stock already
    // represents distinct users. Preserve both completed and in-flight first claims.
    const legacy = !db.prepare('PRAGMA table_info(bonus_campaigns)').all().some(c => c.name === 'max_claims_per_user')
    if (legacy) db.exec(`
      ALTER TABLE bonus_campaigns ADD COLUMN max_claims_per_user INTEGER NOT NULL DEFAULT 1 CHECK (max_claims_per_user > 0);
      ALTER TABLE bonus_claims RENAME TO bonus_claims_legacy;
    `)
    db.exec(`
      CREATE TABLE IF NOT EXISTS bonus_claims (
        campaign_id INTEGER NOT NULL REFERENCES bonus_campaigns(id), user_id INTEGER NOT NULL,
        claim_no INTEGER NOT NULL CHECK (claim_no > 0), prior_subscription_id INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('pending','claimed')),
        created_at INTEGER NOT NULL, confirmed_at INTEGER,
        PRIMARY KEY (campaign_id, user_id, claim_no)
      ) STRICT;
    `)
    if (legacy) db.exec(`
      INSERT INTO bonus_claims (campaign_id, user_id, claim_no, status, created_at, confirmed_at)
        SELECT campaign_id, user_id, 1, status, created_at, confirmed_at FROM bonus_claims_legacy;
      DROP TABLE bonus_claims_legacy;
    `)
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS bonus_claims_pending ON bonus_claims(user_id, campaign_id) WHERE status='pending'")
  })

  // Only the first claim takes a participant slot, even while awaiting confirmation.
  const summary = `SELECT c.id, c.plan_id, c.plan, c.title, c.description, c.stock, c.max_claims_per_user, c.starts_at, c.ends_at, c.enabled,
    count(*) FILTER (WHERE claim_no=1) AS participants,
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
      const { title, description, stock, max_claims_per_user, starts_at, ends_at, enabled, plan_id } = input
      const fields = [title, description, stock, max_claims_per_user, starts_at, ends_at, Number(enabled), actor, now(), JSON.stringify(plan)]
      if (id) {
        const existing = campaign(id)
        if (existing.plan_id !== plan_id) throw new Problem(409, '不能更换已绑定的套餐。', 'The linked plan cannot be changed.')
        if (stock < existing.participants) throw new Problem(409, '总领取人数不能低于已占用名额的人数。', 'The participant limit cannot be lower than the number of reserved places.')
        db.prepare(`UPDATE bonus_campaigns SET title=?, description=?, stock=?, max_claims_per_user=?, starts_at=?, ends_at=?,
          enabled=?, updated_by=?, updated_at=?, plan=? WHERE id=?`).run(...fields, id)
      } else {
        const result = db.prepare(`INSERT INTO bonus_campaigns
          (title, description, stock, max_claims_per_user, starts_at, ends_at, enabled, updated_by, updated_at, plan, plan_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(plan_id) DO NOTHING`).run(...fields, plan_id)
        if (!result.changes) throw new Problem(409, '该套餐已关联其他活动。', 'This plan is already assigned to a campaign.')
      }
    })
  }

  const latest = db.prepare('SELECT status, claim_no FROM bonus_claims WHERE campaign_id=? AND user_id=? ORDER BY claim_no DESC LIMIT 1')
  const pending = db.prepare(`SELECT campaign_id, plan_id, claim_no, prior_subscription_id FROM bonus_claims JOIN bonus_campaigns ON id=campaign_id
    WHERE user_id=? AND status='pending'`)
  const confirm = db.prepare(`UPDATE bonus_claims SET status='claimed', confirmed_at=?
    WHERE campaign_id=? AND user_id=? AND claim_no=? AND status='pending'`)
  const insert = db.prepare(`INSERT INTO bonus_claims (campaign_id,user_id,claim_no,prior_subscription_id,status,created_at,confirmed_at)
    VALUES (?,?,?,?,?,?,?)`)
  function check(id, uid, number) {
    const item = campaign(id)
    const last = latest.get(id, uid)
    // A replay refers only to that ordinal. It can never spend the next claim.
    if (last && number <= last.claim_no) return { item, claim: number === last.claim_no ? last.status : 'claimed' }
    if (number !== (last?.claim_no ?? 0) + 1 || last?.status === 'pending') {
      throw new Problem(409, '领取进度已变更，请刷新后再试。', 'Refresh your claim progress before trying again.')
    }
    if (!open(item, now())) throw new Problem(409, '当前不在活动领取时间内。', 'This campaign is closed.')
    if (number > item.max_claims_per_user) throw new Problem(409, '已达到每人限领次数。', 'You have reached the claim limit.')
    if (!last && item.participants >= item.stock) throw new Problem(409, '活动领取人数已满。', 'All participant places are taken.')
    return { item }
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
        const last = latest.get(row.id, uid)
        if (!open(row, time) && !last) continue
        const { participants, claimed: total, pending, ...item } = hydrate(row)
        const claimed = last ? last.claim_no - Number(last.status === 'pending') : 0
        campaigns.push({ ...item, claim: last?.status ?? null, claimed, remaining: item.stock - participants })
      }
      return { configured, plan_ids, campaigns }
    },
    reserve(id, uid, number, history) {
      return transaction(() => {
        // Recheck both limits after the upstream reads, under the SQLite write lock.
        const { claim } = check(id, uid, number)
        if (claim) return claim
        const time = now()
        if (history && history.count >= number) {
          // A restored database may be missing several grants for this dedicated plan.
          for (let n = number; n <= history.count; n++) insert.run(id, uid, n, 0, 'claimed', time, time)
          return 'claimed'
        }
        insert.run(id, uid, number, history?.latestId ?? 0, 'pending', time, null)
        return 'reserved'
      })
    },
    pendingFor: uid => pending.all(uid),
    confirm(id, uid, number) { confirm.run(now(), id, uid, number) },
    release(id, uid, number) {
      db.prepare("DELETE FROM bonus_claims WHERE campaign_id=? AND user_id=? AND claim_no=? AND status='pending'").run(id, uid, number)
    },
  }
}
