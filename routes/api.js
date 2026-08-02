const express = require('express');
const router = express.Router();
const db = require('../db');
const { status: mcJavaStatus, statusBedrock } = require('minecraft-server-util');

// ── Server Status Cache ───────────────────────────────────────────────────────
const JAVA_HOST = 'velox.mcsh.io';
const JAVA_PORT = 25565;
const BEDROCK_HOST = 'velox.mcsh.io';
const BEDROCK_PORT = 19132;
const STATUS_TTL = 30_000;

let statusCache = null;
let statusCachedAt = 0;

async function fetchLiveStatus() {
  const now = Date.now();
  if (statusCache && now - statusCachedAt < STATUS_TTL) return statusCache;

  let javaOnline = false, players = 0, maxPlayers = 0, version = '1.8–26.2', motd = '', latency = null;
  let bedrockOnline = false;

  try {
    const start = Date.now();
    const j = await mcJavaStatus(JAVA_HOST, JAVA_PORT, { timeout: 5000 });
    javaOnline = true;
    players = j.players?.online ?? 0;
    maxPlayers = j.players?.max ?? 500;
    version = j.version?.name ?? '1.8–26.2';
    motd = (j.motd?.clean ?? []).join(' ').trim() || 'Velox MC — Forge Your Legacy';
    latency = Date.now() - start;
  } catch (_) {}

  try {
    const b = await statusBedrock(BEDROCK_HOST, BEDROCK_PORT, { timeout: 5000 });
    bedrockOnline = b.online ?? true;
  } catch (_) {}

  statusCache = {
    online: javaOnline,
    bedrockOnline,
    players,
    maxPlayers,
    version,
    motd,
    latency,
    javaIp: JAVA_HOST,
    javaPort: String(JAVA_PORT),
    bedrockIp: BEDROCK_HOST,
    bedrockPort: String(BEDROCK_PORT),
    lastUpdated: new Date().toISOString(),
  };
  statusCachedAt = now;
  return statusCache;
}

fetchLiveStatus().catch(() => {});

// ── Server Status ─────────────────────────────────────────────────────────────
router.get('/server-status', async (req, res) => {
  try {
    res.json(await fetchLiveStatus());
  } catch {
    res.json({ online: false, bedrockOnline: false, players: 0, maxPlayers: 500, version: '1.8–26.2', motd: '', latency: null, javaIp: JAVA_HOST, javaPort: '25565', bedrockIp: BEDROCK_HOST, bedrockPort: '19132', lastUpdated: new Date().toISOString() });
  }
});

// ── Community Stats ───────────────────────────────────────────────────────────
router.get('/stats/community', async (req, res) => {
  try {
    const s = await fetchLiveStatus();
    const rows = await db.query("SELECT key, value FROM settings WHERE key = ANY($1::text[])", [['discord_members','total_votes','weekly_events']]);
    const map = {};
    rows.rows.forEach(r => { map[r.key] = r.value; });
    res.json({
      discordMembers: parseInt(map.discord_members) || 0,
      totalVotes: parseInt(map.total_votes) || 0,
      weeklyEvents: parseInt(map.weekly_events) || 0,
      playersOnline: s.players,
    });
  } catch (e) {
    res.json({ discordMembers: 0, totalVotes: 0, weeklyEvents: 0, playersOnline: 0 });
  }
});

// ── Store: Categories ─────────────────────────────────────────────────────────
router.get('/store/categories', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM categories ORDER BY display_order, id');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch categories.' }); }
});

// ── Store: Products ───────────────────────────────────────────────────────────
router.get('/store/products', async (req, res) => {
  try {
    const { category, featured } = req.query;
    let sql = `SELECT p.*, c.slug AS category_slug, c.name AS category_name
               FROM products p LEFT JOIN categories c ON p.category_id = c.id
               WHERE p.status = 'active'`;
    const params = [];
    if (category) {
      params.push(category);
      sql += ` AND c.slug = $${params.length}`;
    }
    if (featured === 'true') {
      sql += ` AND p.featured = TRUE`;
    }
    sql += ' ORDER BY p.display_order, p.id';
    const { rows } = await db.query(sql, params);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Unable to fetch products.' });
  }
});

router.get('/store/products/:slug', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT p.*, c.slug AS category_slug, c.name AS category_name
       FROM products p LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.slug = $1 AND p.status = 'active'`,
      [req.params.slug]
    );
    if (!rows.length) return res.status(404).json({ error: 'Product not found.' });
    res.json(rows[0]);
  } catch { res.status(500).json({ error: 'Unable to fetch product.' }); }
});

// ── News ─────────────────────────────────────────────────────────────────────
router.get('/news', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 10, 50);
    const offset = parseInt(req.query.offset) || 0;
    const { rows } = await db.query('SELECT * FROM news ORDER BY published_at DESC LIMIT $1 OFFSET $2', [limit, offset]);
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch news.' }); }
});

router.get('/news/:id', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM news WHERE id=$1 OR slug=$2', [parseInt(req.params.id) || 0, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    res.json(rows[0]);
  } catch { res.status(500).json({ error: 'Unable to fetch article.' }); }
});

// ── Events ───────────────────────────────────────────────────────────────────
router.get('/events', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM events WHERE active=TRUE ORDER BY starts_at ASC');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch events.' }); }
});

// ── Announcements ─────────────────────────────────────────────────────────────
router.get('/announcements', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM announcements ORDER BY created_at DESC LIMIT 10');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch announcements.' }); }
});

// ── Leaderboards ─────────────────────────────────────────────────────────────
router.get('/leaderboards', async (req, res) => {
  try {
    const allowed = ['kills','wealth','playtime','level','hearts','votes','deaths','blocks_mined'];
    const type = allowed.includes(req.query.type) ? req.query.type : 'kills';
    const limit = Math.min(parseInt(req.query.limit) || 10, 50);
    const { rows } = await db.query(
      'SELECT rank, username, value, updated_at FROM leaderboards WHERE type=$1 ORDER BY rank ASC LIMIT $2',
      [type, limit]
    );
    if (!rows.length) {
      return res.json({ data: [], message: 'No leaderboard data yet. Data is pushed by the Minecraft server plugin.' });
    }
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch leaderboards.' }); }
});

// ── Vote Sites ────────────────────────────────────────────────────────────────
router.get('/vote/sites', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM vote_sites WHERE active=TRUE ORDER BY id');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch vote sites.' }); }
});

// ── FAQ ───────────────────────────────────────────────────────────────────────
router.get('/faq', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM faq ORDER BY display_order, id');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch FAQ.' }); }
});

// ── Wiki ──────────────────────────────────────────────────────────────────────
router.get('/wiki', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM wiki ORDER BY id');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch wiki.' }); }
});

// ── Gallery ───────────────────────────────────────────────────────────────────
router.get('/gallery', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM gallery ORDER BY display_order, id');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch gallery.' }); }
});

// ── Changelog ─────────────────────────────────────────────────────────────────
router.get('/changelog', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM changelog ORDER BY date DESC');
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch changelog.' }); }
});

// ── Online Players (from plugin-pushed data) ──────────────────────────────────
router.get('/players/online', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT username, current_rank, kills, deaths, hearts, level, wealth, playtime
       FROM player_stats WHERE online = true ORDER BY kills DESC, username ASC LIMIT 100`
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: 'Unable to fetch online players.' });
  }
});

// ── Player Profile (Mojang API) ───────────────────────────────────────────────
router.get('/player/:username', async (req, res) => {
  try {
    const username = req.params.username.replace(/[^a-zA-Z0-9_]/g, '');
    if (!username) return res.status(400).json({ error: 'Invalid username.' });

    // Check Mojang API
    const mojangRes = await fetch(`https://api.mojang.com/users/profiles/minecraft/${username}`);
    if (!mojangRes.ok) return res.status(404).json({ error: 'Minecraft account not found.' });
    const mojang = await mojangRes.json();

    // Check local stats
    const { rows } = await db.query('SELECT * FROM player_stats WHERE uuid=$1 OR username ILIKE $2 LIMIT 1', [mojang.id, username]);
    const stats = rows[0] || null;

    res.json({
      uuid: mojang.id,
      username: mojang.name,
      skinUrl: `https://mc-heads.net/avatar/${mojang.name}/64`,
      bodyUrl: `https://mc-heads.net/body/${mojang.name}/128`,
      stats: stats ? {
        rank: stats.current_rank,
        playtime: stats.playtime,
        kills: stats.kills,
        deaths: stats.deaths,
        hearts: stats.hearts,
        level: stats.level,
        wealth: stats.wealth,
        voteCount: stats.vote_count,
        joinDate: stats.join_date,
        lastSeen: stats.last_seen,
        online: stats.online,
      } : null,
    });
  } catch (e) {
    console.error('Player lookup error:', e.message);
    res.status(500).json({ error: 'Unable to fetch player profile.' });
  }
});

// ── Contact ───────────────────────────────────────────────────────────────────
router.post('/contact', async (req, res) => {
  const { minecraftUsername, discordId, subject, message } = req.body;
  if (!minecraftUsername || !discordId || !message) {
    return res.status(400).json({ error: 'Minecraft username, Discord ID and message are required.' });
  }
  // Sanitize
  const safeUser = String(minecraftUsername).slice(0, 50).replace(/[<>"']/g, '');
  const safeDiscord = String(discordId).slice(0, 100).replace(/[<>"']/g, '');
  const safeSubject = String(subject || '').slice(0, 200);
  const safeMsg = String(message).slice(0, 2000);

  try {
    await db.query(
      `INSERT INTO contact_messages (minecraft_username, discord_id, subject, message) VALUES ($1,$2,$3,$4)`,
      [safeUser, safeDiscord, safeSubject || null, safeMsg]
    );
  } catch (e) {
    console.error('[Contact] DB save failed:', e.message);
  }
  res.json({ success: true, message: "Your message has been received. We'll get back to you within 24 hours." });
});

// ── Staff Application ─────────────────────────────────────────────────────────
router.post('/staff/apply', async (req, res) => {
  const { minecraftUsername, discordUsername, age, role, experience, whyChooseYou, agreedToTerms, country, timezone, previousServers, portfolio, additionalInfo } = req.body;
  if (!minecraftUsername || !discordUsername || !age || !role || !experience || !whyChooseYou) {
    return res.status(400).json({ error: 'All required fields must be filled.' });
  }
  if (!agreedToTerms) return res.status(400).json({ error: 'You must agree to the terms.' });

  try {
    await db.query(
      `INSERT INTO staff_applications (minecraft_username, discord_username, age, role, timezone, experience, why_choose_you, agreed_to_terms, country, previous_servers, portfolio, additional_info)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [minecraftUsername, discordUsername, parseInt(age), role, timezone || null, experience, whyChooseYou, true, country || null, previousServers || null, portfolio || null, additionalInfo || null]
    );
    res.status(201).json({ success: true, message: 'Your application has been submitted. Our team will review it within 7 days.' });
  } catch (e) {
    console.error('Staff apply error:', e.message);
    res.status(500).json({ error: 'Failed to submit application. Please try again.' });
  }
});

// ── Settings (public subset) ──────────────────────────────────────────────────
router.get('/settings/public', async (req, res) => {
  try {
    const allowed = ['discord_url','whatsapp_number','instagram_handle','java_ip','java_port','bedrock_ip','bedrock_port'];
    const { rows } = await db.query('SELECT key, value FROM settings WHERE key = ANY($1::text[])', [allowed]);
    const map = {};
    rows.forEach(r => { map[r.key] = r.value; });
    res.json(map);
  } catch { res.status(500).json({ error: 'Unable to fetch settings.' }); }
});

module.exports = router;
module.exports.fetchLiveStatus = fetchLiveStatus;
