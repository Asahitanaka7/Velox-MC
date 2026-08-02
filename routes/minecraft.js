/**
 * Minecraft Plugin API
 * The MC server plugin authenticates with an API key (header: X-Plugin-Key)
 * and pushes live data here: leaderboards, player stats, etc.
 *
 * Setup:
 *  1. Generate an API key in the Admin Panel
 *  2. Add it to your Minecraft plugin config
 *  3. The plugin sends POST requests to these endpoints
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const bcrypt = require('bcrypt');

// ── API Key Auth Middleware ────────────────────────────────────────────────────
async function requirePluginKey(req, res, next) {
  const key = req.headers['x-plugin-key'];
  if (!key) return res.status(401).json({ error: 'Missing X-Plugin-Key header.' });

  try {
    const { rows } = await db.query('SELECT key_hash FROM api_keys WHERE active=TRUE');
    for (const row of rows) {
      if (await bcrypt.compare(key, row.key_hash)) return next();
    }
    return res.status(403).json({ error: 'Invalid API key.' });
  } catch (e) {
    return res.status(500).json({ error: 'Auth check failed.' });
  }
}

// ── Push Leaderboard Data ─────────────────────────────────────────────────────
// POST /api/minecraft/leaderboard
// Body: { type: "kills", data: [{ rank: 1, username: "...", value: 1234 }, ...] }
router.post('/leaderboard', requirePluginKey, async (req, res) => {
  const { type, data } = req.body;
  const allowed = ['kills','wealth','playtime','level','hearts','votes','deaths','blocks_mined'];
  if (!type || !allowed.includes(type)) {
    return res.status(400).json({ error: `Invalid type. Must be one of: ${allowed.join(', ')}` });
  }
  if (!Array.isArray(data) || !data.length) {
    return res.status(400).json({ error: 'data must be a non-empty array of { rank, username, value }.' });
  }

  try {
    // Delete old entries for this type then insert fresh
    await db.query('DELETE FROM leaderboards WHERE type=$1', [type]);
    for (const entry of data.slice(0, 50)) {
      if (!entry.username || entry.rank == null || entry.value == null) continue;
      await db.query(
        `INSERT INTO leaderboards (type, rank, username, value, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (type, rank) DO UPDATE SET username=$3, value=$4, updated_at=NOW()`,
        [type, parseInt(entry.rank), String(entry.username).slice(0, 50), parseInt(entry.value)]
      );
    }
    res.json({ success: true, message: `Leaderboard '${type}' updated with ${Math.min(data.length, 50)} entries.` });
  } catch (e) {
    console.error('Leaderboard push error:', e.message);
    res.status(500).json({ error: 'Failed to update leaderboard.' });
  }
});

// ── Push Player Stats ─────────────────────────────────────────────────────────
// POST /api/minecraft/player
// Body: { uuid, username, rank, playtime, kills, deaths, hearts, level, wealth, vote_count, online, last_seen, join_date }
router.post('/player', requirePluginKey, async (req, res) => {
  const { uuid, username } = req.body;
  if (!uuid || !username) return res.status(400).json({ error: 'uuid and username required.' });

  try {
    await db.query(
      `INSERT INTO player_stats (uuid, username, current_rank, playtime, kills, deaths, hearts, level, wealth, vote_count, online, last_seen, join_date, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
       ON CONFLICT (uuid) DO UPDATE SET
         username=$2, current_rank=$3, playtime=$4, kills=$5, deaths=$6, hearts=$7, level=$8,
         wealth=$9, vote_count=$10, online=$11, last_seen=$12, join_date=COALESCE(player_stats.join_date,$13), updated_at=NOW()`,
      [
        uuid,
        String(username).slice(0, 50),
        req.body.rank || null,
        parseInt(req.body.playtime) || 0,
        parseInt(req.body.kills) || 0,
        parseInt(req.body.deaths) || 0,
        parseInt(req.body.hearts) || 20,
        parseInt(req.body.level) || 1,
        parseInt(req.body.wealth) || 0,
        parseInt(req.body.vote_count) || 0,
        Boolean(req.body.online),
        req.body.last_seen || new Date().toISOString(),
        req.body.join_date || new Date().toISOString(),
      ]
    );
    res.json({ success: true, message: `Player ${username} updated.` });
  } catch (e) {
    console.error('Player push error:', e.message);
    res.status(500).json({ error: 'Failed to update player.' });
  }
});

// ── Push Bulk Players ─────────────────────────────────────────────────────────
// POST /api/minecraft/players/bulk
// Body: { players: [...] }
router.post('/players/bulk', requirePluginKey, async (req, res) => {
  const { players } = req.body;
  if (!Array.isArray(players)) return res.status(400).json({ error: 'players array required.' });

  let updated = 0;
  for (const p of players.slice(0, 500)) {
    if (!p.uuid || !p.username) continue;
    try {
      await db.query(
        `INSERT INTO player_stats (uuid, username, current_rank, playtime, kills, deaths, hearts, level, wealth, vote_count, online, last_seen, join_date, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
         ON CONFLICT (uuid) DO UPDATE SET
           username=$2, current_rank=$3, playtime=$4, kills=$5, deaths=$6, hearts=$7, level=$8,
           wealth=$9, vote_count=$10, online=$11, last_seen=$12, join_date=COALESCE(player_stats.join_date,$13), updated_at=NOW()`,
        [p.uuid, String(p.username).slice(0,50), p.rank||null, p.playtime||0, p.kills||0, p.deaths||0, p.hearts||20, p.level||1, p.wealth||0, p.vote_count||0, !!p.online, p.last_seen||new Date().toISOString(), p.join_date||new Date().toISOString()]
      );
      updated++;
    } catch (_) {}
  }
  res.json({ success: true, updated });
});

// ── Push Server Status (TPS, uptime, live player count from plugin) ───────────
// POST /api/minecraft/status
// Body: { tps, online, max_players, version, motd, uptime, server_name }
let pluginStatus = null;
router.post('/status', requirePluginKey, (req, res) => {
  const { tps, online, max_players, version, motd, uptime, server_name } = req.body;
  pluginStatus = {
    tps:         parseFloat(tps)        || 20.0,
    online:      parseInt(online)       || 0,
    max_players: parseInt(max_players)  || 0,
    version:     version   || '',
    motd:        motd      || '',
    uptime:      parseInt(uptime)       || 0,
    server_name: server_name || 'Velox MC',
    updated_at:  new Date().toISOString(),
  };
  res.json({ success: true });
});

// ── Get Latest Plugin Status (internal helper for api.js) ─────────────────────
router.getPluginStatus = () => pluginStatus;

// ── Mark Order as Delivered ───────────────────────────────────────────────────
// POST /api/minecraft/delivery/confirm
// Body: { orderRef }
router.post('/delivery/confirm', requirePluginKey, async (req, res) => {
  const { orderRef } = req.body;
  if (!orderRef) return res.status(400).json({ error: 'orderRef required.' });
  try {
    await db.query(`UPDATE orders SET delivery_status='delivered', updated_at=NOW() WHERE order_ref=$1`, [orderRef]);
    res.json({ success: true });
  } catch { res.status(500).json({ error: 'Failed to update delivery.' }); }
});

// ── Get Pending Deliveries ─────────────────────────────────────────────────────
// GET /api/minecraft/delivery/pending
// Plugin polls this to know which orders to execute commands for
router.get('/delivery/pending', requirePluginKey, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT o.order_ref, o.minecraft_username,
              json_agg(json_build_object('name',oi.product_name,'product_id',oi.product_id,'qty',oi.quantity)) AS items,
              (SELECT json_agg(p.commands) FROM products p WHERE p.id = ANY(ARRAY(SELECT oi2.product_id FROM order_items oi2 WHERE oi2.order_id=o.id))) AS commands
       FROM orders o
       JOIN order_items oi ON oi.order_id=o.id
       WHERE o.payment_status='paid' AND o.delivery_status='pending'
       GROUP BY o.id
       ORDER BY o.created_at ASC
       LIMIT 50`
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch pending deliveries.' });
  }
});

module.exports = router;
