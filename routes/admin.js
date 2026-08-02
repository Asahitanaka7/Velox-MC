const express = require('express');
const router = express.Router();
const db = require('../db');
const bcrypt = require('bcrypt');

// ── Auth Middleware ────────────────────────────────────────────────────────────
function requireAdmin(req, res, next) {
  if (req.session?.adminLoggedIn) return next();
  res.status(401).json({ error: 'Unauthorized. Please log in.' });
}

// ── Login ─────────────────────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required.' });

  try {
    // Check DB admins first
    const { rows } = await db.query('SELECT * FROM admin_users WHERE username=$1', [username]);
    if (rows.length) {
      const valid = await bcrypt.compare(password, rows[0].password_hash);
      if (valid) {
        req.session.adminLoggedIn = true;
        req.session.adminUser = username;
        return res.json({ success: true });
      }
    }
    // Fallback: env-based admin
    const envUser = process.env.ADMIN_USERNAME || 'admin';
    const envPass = process.env.ADMIN_PASSWORD;
    if (envPass && username === envUser && password === envPass) {
      req.session.adminLoggedIn = true;
      req.session.adminUser = username;
      return res.json({ success: true });
    }
    res.status(401).json({ error: 'Invalid credentials.' });
  } catch (e) {
    res.status(500).json({ error: 'Login failed.' });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

router.get('/me', requireAdmin, (req, res) => {
  res.json({ username: req.session.adminUser });
});

// ── Dashboard Stats ───────────────────────────────────────────────────────────
router.get('/stats', requireAdmin, async (req, res) => {
  try {
    const [orders, products, apps, players] = await Promise.all([
      db.query("SELECT COUNT(*) total, SUM(CASE WHEN payment_status='paid' THEN amount ELSE 0 END) revenue, COUNT(CASE WHEN payment_status='paid' AND delivery_status='pending' THEN 1 END) pending_delivery FROM orders"),
      db.query("SELECT COUNT(*) total FROM products WHERE status='active'"),
      db.query("SELECT COUNT(*) total, COUNT(CASE WHEN status='pending' THEN 1 END) pending FROM staff_applications"),
      db.query("SELECT COUNT(*) total FROM player_stats"),
    ]);
    res.json({
      totalOrders: parseInt(orders.rows[0].total),
      totalRevenue: parseFloat(orders.rows[0].revenue) || 0,
      pendingDelivery: parseInt(orders.rows[0].pending_delivery),
      activeProducts: parseInt(products.rows[0].total),
      totalApplications: parseInt(apps.rows[0].total),
      pendingApplications: parseInt(apps.rows[0].pending),
      trackedPlayers: parseInt(players.rows[0].total),
    });
  } catch (e) { res.status(500).json({ error: 'Failed to fetch stats.' }); }
});

// ══════════════════════════════════════════════════════
// PRODUCTS
// ══════════════════════════════════════════════════════
router.get('/products', requireAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT p.*, c.slug AS category_slug, c.name AS category_name FROM products p LEFT JOIN categories c ON p.category_id=c.id ORDER BY p.display_order, p.id`);
    res.json(rows);
  } catch { res.status(500).json({ error: 'Failed.' }); }
});

router.post('/products', requireAdmin, async (req, res) => {
  const { name, slug, description, category_id, price, sale_price, image_url, badge, badge_color, benefits, commands, featured, status, display_order } = req.body;
  if (!name || !price) return res.status(400).json({ error: 'name and price required.' });
  try {
    const auto_slug = slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const { rows } = await db.query(
      `INSERT INTO products (name,slug,description,category_id,price,sale_price,image_url,badge,badge_color,benefits,commands,featured,status,display_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [name, auto_slug, description||null, category_id||null, price, sale_price||null, image_url||null, badge||null, badge_color||null,
       JSON.stringify(benefits||[]), JSON.stringify(commands||[]), !!featured, status||'active', display_order||0]
    );
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/products/:id', requireAdmin, async (req, res) => {
  const { name, description, category_id, price, sale_price, image_url, badge, badge_color, benefits, commands, featured, status, display_order } = req.body;
  try {
    const { rows } = await db.query(
      `UPDATE products SET name=$1,description=$2,category_id=$3,price=$4,sale_price=$5,image_url=$6,badge=$7,badge_color=$8,benefits=$9,commands=$10,featured=$11,status=$12,display_order=$13 WHERE id=$14 RETURNING *`,
      [name, description||null, category_id||null, price, sale_price||null, image_url||null, badge||null, badge_color||null,
       JSON.stringify(benefits||[]), JSON.stringify(commands||[]), !!featured, status||'active', display_order||0, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/products/:id', requireAdmin, async (req, res) => {
  try {
    await db.query('UPDATE products SET status=$1 WHERE id=$2', ['archived', req.params.id]);
    res.json({ success: true });
  } catch { res.status(500).json({ error: 'Failed.' }); }
});

// ══════════════════════════════════════════════════════
// CATEGORIES
// ══════════════════════════════════════════════════════
router.get('/categories', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM categories ORDER BY display_order, id');
  res.json(rows);
});
router.post('/categories', requireAdmin, async (req, res) => {
  const { name, slug, icon, description, display_order } = req.body;
  try {
    const { rows } = await db.query(`INSERT INTO categories (name,slug,icon,description,display_order) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [name, slug, icon||'diamond', description||null, display_order||0]);
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/categories/:id', requireAdmin, async (req, res) => {
  const { name, icon, description, display_order } = req.body;
  try {
    const { rows } = await db.query(`UPDATE categories SET name=$1,icon=$2,description=$3,display_order=$4 WHERE id=$5 RETURNING *`, [name, icon||'diamond', description||null, display_order||0, req.params.id]);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ══════════════════════════════════════════════════════
// ORDERS
// ══════════════════════════════════════════════════════
router.get('/orders', requireAdmin, async (req, res) => {
  try {
    const { status, limit = 50, offset = 0 } = req.query;
    let sql = `SELECT o.*, json_agg(json_build_object('name',oi.product_name,'qty',oi.quantity,'price',oi.price)) AS items
               FROM orders o LEFT JOIN order_items oi ON oi.order_id=o.id`;
    const params = [];
    if (status) { params.push(status); sql += ` WHERE o.payment_status=$${params.length}`; }
    sql += ` GROUP BY o.id ORDER BY o.created_at DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`;
    params.push(parseInt(limit), parseInt(offset));
    const { rows } = await db.query(sql, params);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Failed.' }); }
});

router.put('/orders/:id/delivery', requireAdmin, async (req, res) => {
  const { delivery_status } = req.body;
  const allowed = ['pending','delivered','failed'];
  if (!allowed.includes(delivery_status)) return res.status(400).json({ error: 'Invalid status.' });
  try {
    const { rows } = await db.query(`UPDATE orders SET delivery_status=$1, updated_at=NOW() WHERE id=$2 RETURNING *`, [delivery_status, req.params.id]);
    res.json(rows[0]);
  } catch { res.status(500).json({ error: 'Failed.' }); }
});

// ══════════════════════════════════════════════════════
// COUPONS
// ══════════════════════════════════════════════════════
router.get('/coupons', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM coupons ORDER BY created_at DESC');
  res.json(rows);
});
router.post('/coupons', requireAdmin, async (req, res) => {
  const { code, type, value, min_purchase, max_uses, expires_at, active } = req.body;
  if (!code || !type || !value) return res.status(400).json({ error: 'code, type, value required.' });
  try {
    const { rows } = await db.query(
      `INSERT INTO coupons (code,type,value,min_purchase,max_uses,expires_at,active) VALUES (UPPER($1),$2,$3,$4,$5,$6,$7) RETURNING *`,
      [code.trim(), type, value, min_purchase||0, max_uses||null, expires_at||null, active !== false]
    );
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/coupons/:id', requireAdmin, async (req, res) => {
  const { active, max_uses, expires_at } = req.body;
  try {
    const { rows } = await db.query(`UPDATE coupons SET active=$1,max_uses=$2,expires_at=$3 WHERE id=$4 RETURNING *`, [active, max_uses||null, expires_at||null, req.params.id]);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/coupons/:id', requireAdmin, async (req, res) => {
  await db.query('DELETE FROM coupons WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
// NEWS
// ══════════════════════════════════════════════════════
router.get('/news', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM news ORDER BY published_at DESC');
  res.json(rows);
});
router.post('/news', requireAdmin, async (req, res) => {
  const { title, slug, excerpt, content, thumbnail, author, category, tags, published_at } = req.body;
  if (!title) return res.status(400).json({ error: 'title required.' });
  const auto_slug = slug || title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now();
  try {
    const { rows } = await db.query(
      `INSERT INTO news (title,slug,excerpt,content,thumbnail,author,category,tags,published_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [title, auto_slug, excerpt||null, content||null, thumbnail||null, author||'VeloxAdmin', category||'update', JSON.stringify(tags||[]), published_at||new Date().toISOString()]
    );
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/news/:id', requireAdmin, async (req, res) => {
  const { title, excerpt, content, thumbnail, author, category, tags, published_at } = req.body;
  try {
    const { rows } = await db.query(
      `UPDATE news SET title=$1,excerpt=$2,content=$3,thumbnail=$4,author=$5,category=$6,tags=$7,published_at=$8 WHERE id=$9 RETURNING *`,
      [title, excerpt||null, content||null, thumbnail||null, author||'VeloxAdmin', category||'update', JSON.stringify(tags||[]), published_at, req.params.id]
    );
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/news/:id', requireAdmin, async (req, res) => {
  await db.query('DELETE FROM news WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
// ANNOUNCEMENTS
// ══════════════════════════════════════════════════════
router.get('/announcements', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM announcements ORDER BY created_at DESC');
  res.json(rows);
});
router.post('/announcements', requireAdmin, async (req, res) => {
  const { title, content, priority, icon } = req.body;
  if (!title || !content) return res.status(400).json({ error: 'title and content required.' });
  try {
    const { rows } = await db.query(`INSERT INTO announcements (title,content,priority,icon) VALUES ($1,$2,$3,$4) RETURNING *`, [title, content, priority||'medium', icon||'bell']);
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/announcements/:id', requireAdmin, async (req, res) => {
  await db.query('DELETE FROM announcements WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
// EVENTS
// ══════════════════════════════════════════════════════
router.get('/events', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM events ORDER BY starts_at');
  res.json(rows);
});
router.post('/events', requireAdmin, async (req, res) => {
  const { title, description, starts_at, ends_at, type, prize, slots, slots_left, icon } = req.body;
  if (!title) return res.status(400).json({ error: 'title required.' });
  try {
    const { rows } = await db.query(`INSERT INTO events (title,description,starts_at,ends_at,type,prize,slots,slots_left,icon) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [title, description||null, starts_at||null, ends_at||null, type||'pvp', prize||null, slots||null, slots_left||null, icon||'compass']);
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/events/:id', requireAdmin, async (req, res) => {
  const { title, description, starts_at, ends_at, type, prize, slots, slots_left, icon, active } = req.body;
  try {
    const { rows } = await db.query(`UPDATE events SET title=$1,description=$2,starts_at=$3,ends_at=$4,type=$5,prize=$6,slots=$7,slots_left=$8,icon=$9,active=$10 WHERE id=$11 RETURNING *`,
      [title, description||null, starts_at||null, ends_at||null, type||'pvp', prize||null, slots||null, slots_left||null, icon||'compass', active!==false, req.params.id]);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/events/:id', requireAdmin, async (req, res) => {
  await db.query('DELETE FROM events WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
// SETTINGS
// ══════════════════════════════════════════════════════
router.get('/settings', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM settings ORDER BY key');
  res.json(rows);
});
router.put('/settings', requireAdmin, async (req, res) => {
  const { updates } = req.body; // { key: value, ... }
  if (!updates || typeof updates !== 'object') return res.status(400).json({ error: 'updates object required.' });
  try {
    for (const [key, value] of Object.entries(updates)) {
      await db.query(`INSERT INTO settings (key,value,updated_at) VALUES ($1,$2,NOW()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()`, [key, value]);
    }
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ══════════════════════════════════════════════════════
// STAFF APPLICATIONS
// ══════════════════════════════════════════════════════
router.get('/applications', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM staff_applications ORDER BY created_at DESC');
  res.json(rows);
});
router.put('/applications/:id', requireAdmin, async (req, res) => {
  const { status } = req.body;
  if (!['pending','accepted','rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  const { rows } = await db.query('UPDATE staff_applications SET status=$1 WHERE id=$2 RETURNING *', [status, req.params.id]);
  res.json(rows[0]);
});

// ══════════════════════════════════════════════════════
// API KEYS (for MC plugin)
// ══════════════════════════════════════════════════════
router.get('/apikeys', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT id, label, active, created_at FROM api_keys ORDER BY created_at DESC');
  res.json(rows);
});
router.post('/apikeys', requireAdmin, async (req, res) => {
  const { label } = req.body;
  const rawKey = require('crypto').randomBytes(32).toString('hex');
  const hash = await bcrypt.hash(rawKey, 10);
  try {
    const { rows } = await db.query('INSERT INTO api_keys (key_hash, label, active) VALUES ($1,$2,TRUE) RETURNING id, label, active, created_at', [hash, label||'MC Plugin']);
    // Return the raw key once — it will never be shown again
    res.status(201).json({ ...rows[0], key: rawKey, note: 'Copy this key now — it will not be shown again.' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/apikeys/:id', requireAdmin, async (req, res) => {
  await db.query('UPDATE api_keys SET active=FALSE WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
// PLAYERS
// ══════════════════════════════════════════════════════
router.get('/players', requireAdmin, async (req, res) => {
  const { limit = 50, offset = 0, search } = req.query;
  let sql = 'SELECT * FROM player_stats';
  const params = [];
  if (search) { params.push(`%${search}%`); sql += ` WHERE username ILIKE $1`; }
  sql += ` ORDER BY kills DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`;
  params.push(parseInt(limit), parseInt(offset));
  const { rows } = await db.query(sql, params);
  res.json(rows);
});

// ══════════════════════════════════════════════════════
// CHANGELOG
// ══════════════════════════════════════════════════════
router.get('/changelog', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM changelog ORDER BY date DESC');
  res.json(rows);
});
router.post('/changelog', requireAdmin, async (req, res) => {
  const { version, date, changes } = req.body;
  if (!version || !date) return res.status(400).json({ error: 'version and date required.' });
  try {
    const { rows } = await db.query('INSERT INTO changelog (version,date,changes) VALUES ($1,$2,$3) RETURNING *', [version, date, JSON.stringify(changes||[])]);
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/changelog/:id', requireAdmin, async (req, res) => {
  await db.query('DELETE FROM changelog WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
// WIKI
// ══════════════════════════════════════════════════════
router.get('/wiki', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM wiki ORDER BY id');
  res.json(rows);
});
router.post('/wiki', requireAdmin, async (req, res) => {
  const { title, slug, category, icon, description, content } = req.body;
  const auto_slug = slug || title?.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  try {
    const { rows } = await db.query('INSERT INTO wiki (title,slug,category,icon,description,content) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [title, auto_slug, category||null, icon||'book', description||null, content||null]);
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/wiki/:id', requireAdmin, async (req, res) => {
  const { title, category, icon, description, content } = req.body;
  try {
    const { rows } = await db.query('UPDATE wiki SET title=$1,category=$2,icon=$3,description=$4,content=$5,updated_at=NOW() WHERE id=$6 RETURNING *', [title, category||null, icon||'book', description||null, content||null, req.params.id]);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/wiki/:id', requireAdmin, async (req, res) => {
  await db.query('DELETE FROM wiki WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

// ══════════════════════════════════════════════════════
// CONTACT MESSAGES
// ══════════════════════════════════════════════════════
router.get('/contact-messages', requireAdmin, async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 100');
    res.json(rows);
  } catch (e) { res.status(500).json({ error: 'Failed.' }); }
});
router.put('/contact-messages/:id', requireAdmin, async (req, res) => {
  const { status } = req.body;
  if (!['new','read','resolved'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  const { rows } = await db.query('UPDATE contact_messages SET status=$1 WHERE id=$2 RETURNING *', [status, req.params.id]);
  res.json(rows[0]);
});

// ══════════════════════════════════════════════════════
// FAQ
// ══════════════════════════════════════════════════════
router.get('/faq', requireAdmin, async (req, res) => {
  const { rows } = await db.query('SELECT * FROM faq ORDER BY display_order');
  res.json(rows);
});
router.post('/faq', requireAdmin, async (req, res) => {
  const { question, answer, category, display_order } = req.body;
  if (!question || !answer) return res.status(400).json({ error: 'question and answer required.' });
  try {
    const { rows } = await db.query('INSERT INTO faq (question,answer,category,display_order) VALUES ($1,$2,$3,$4) RETURNING *', [question, answer, category||'general', display_order||0]);
    res.status(201).json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/faq/:id', requireAdmin, async (req, res) => {
  await db.query('DELETE FROM faq WHERE id=$1', [req.params.id]);
  res.json({ success: true });
});

module.exports = router;
