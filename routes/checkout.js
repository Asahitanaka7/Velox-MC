const express = require('express');
const router = express.Router();
const db = require('../db');
const { v4: uuidv4 } = require('uuid');

// Generate a short order ref like VX-20260802-A3K7
function genOrderRef() {
  const d = new Date().toISOString().slice(0,10).replace(/-/g,'');
  const r = Math.random().toString(36).slice(2,6).toUpperCase();
  return `VX-${d}-${r}`;
}

// ── Verify Minecraft Username ──────────────────────────────────────────────────
router.post('/verify-username', async (req, res) => {
  const { username } = req.body;
  if (!username || !/^[a-zA-Z0-9_]{2,16}$/.test(username)) {
    return res.status(400).json({ error: 'Invalid username format. Must be 2-16 characters (letters, numbers, underscores).' });
  }
  try {
    const mojangRes = await fetch(`https://api.mojang.com/users/profiles/minecraft/${username}`);
    if (!mojangRes.ok) {
      return res.status(404).json({ error: 'Minecraft account not found. Please check the username.' });
    }
    const data = await mojangRes.json();
    // Check existing rank from player_stats
    const { rows } = await db.query('SELECT current_rank FROM player_stats WHERE uuid=$1 LIMIT 1', [data.id]);
    res.json({
      valid: true,
      uuid: data.id,
      username: data.name,
      skinUrl: `https://mc-heads.net/avatar/${data.name}/100`,
      bodyUrl: `https://mc-heads.net/body/${data.name}/128`,
      currentRank: rows[0]?.current_rank || null,
    });
  } catch (e) {
    res.status(500).json({ error: 'Unable to verify username right now. Please try again.' });
  }
});

// ── Cart: Get ─────────────────────────────────────────────────────────────────
router.get('/cart', (req, res) => {
  if (!req.session.cart) req.session.cart = [];
  res.json({ cart: req.session.cart, total: cartTotal(req.session.cart) });
});

// ── Cart: Add ─────────────────────────────────────────────────────────────────
router.post('/cart/add', async (req, res) => {
  const { productId } = req.body;
  if (!productId) return res.status(400).json({ error: 'productId required.' });

  try {
    const { rows } = await db.query("SELECT * FROM products WHERE id=$1 AND status='active'", [productId]);
    if (!rows.length) return res.status(404).json({ error: 'Product not found.' });
    const p = rows[0];

    if (!req.session.cart) req.session.cart = [];

    const existing = req.session.cart.find(i => i.productId === p.id);
    if (existing) {
      existing.quantity = (existing.quantity || 1) + 1;
    } else {
      req.session.cart.push({
        productId: p.id,
        name: p.name,
        price: parseFloat(p.sale_price || p.price),
        originalPrice: parseFloat(p.price),
        image: p.image_url,
        slug: p.slug,
        quantity: 1,
      });
    }

    res.json({ success: true, cart: req.session.cart, total: cartTotal(req.session.cart) });
  } catch (e) {
    res.status(500).json({ error: 'Unable to add to cart.' });
  }
});

// ── Cart: Remove ─────────────────────────────────────────────────────────────
router.post('/cart/remove', (req, res) => {
  const { productId } = req.body;
  if (!req.session.cart) req.session.cart = [];
  req.session.cart = req.session.cart.filter(i => i.productId !== productId);
  res.json({ success: true, cart: req.session.cart, total: cartTotal(req.session.cart) });
});

// ── Cart: Update Qty ──────────────────────────────────────────────────────────
router.post('/cart/update', (req, res) => {
  const { productId, quantity } = req.body;
  if (!req.session.cart) req.session.cart = [];
  const item = req.session.cart.find(i => i.productId === productId);
  if (item) {
    if (quantity <= 0) {
      req.session.cart = req.session.cart.filter(i => i.productId !== productId);
    } else {
      item.quantity = Math.min(parseInt(quantity), 99);
    }
  }
  res.json({ success: true, cart: req.session.cart, total: cartTotal(req.session.cart) });
});

// ── Cart: Clear ───────────────────────────────────────────────────────────────
router.post('/cart/clear', (req, res) => {
  req.session.cart = [];
  res.json({ success: true });
});

// ── Coupon: Validate ──────────────────────────────────────────────────────────
router.post('/coupon/validate', async (req, res) => {
  const { code, cartTotal: total } = req.body;
  if (!code) return res.status(400).json({ error: 'Coupon code required.' });

  try {
    const { rows } = await db.query(
      `SELECT * FROM coupons WHERE code = UPPER($1) AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) AND (max_uses IS NULL OR used_count < max_uses)`,
      [code.trim()]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invalid or expired coupon code.' });
    const c = rows[0];
    if (parseFloat(total) < parseFloat(c.min_purchase)) {
      return res.status(400).json({ error: `Minimum purchase of $${parseFloat(c.min_purchase).toFixed(2)} required.` });
    }
    const discount = c.type === 'percent'
      ? (parseFloat(total) * parseFloat(c.value) / 100)
      : parseFloat(c.value);
    res.json({
      valid: true,
      code: c.code,
      type: c.type,
      value: parseFloat(c.value),
      discount: Math.min(discount, parseFloat(total)),
    });
  } catch (e) {
    res.status(500).json({ error: 'Unable to validate coupon.' });
  }
});

// ── Checkout: Create Order ─────────────────────────────────────────────────────
router.post('/checkout', async (req, res) => {
  const { minecraftUsername, discordId, couponCode, paymentMethod } = req.body;

  if (!minecraftUsername || !discordId) {
    return res.status(400).json({ error: 'Minecraft username and Discord ID are required.' });
  }
  if (!/^[a-zA-Z0-9_]{2,16}$/.test(minecraftUsername)) {
    return res.status(400).json({ error: 'Invalid Minecraft username.' });
  }

  if (!req.session.cart || !req.session.cart.length) {
    return res.status(400).json({ error: 'Your cart is empty.' });
  }

  let subtotal = cartTotal(req.session.cart);
  let discountAmount = 0;
  let appliedCoupon = null;

  // Apply coupon if provided
  if (couponCode) {
    try {
      const { rows } = await db.query(
        `SELECT * FROM coupons WHERE code=UPPER($1) AND active=TRUE AND (expires_at IS NULL OR expires_at > NOW()) AND (max_uses IS NULL OR used_count < max_uses)`,
        [couponCode.trim()]
      );
      if (rows.length && subtotal >= parseFloat(rows[0].min_purchase)) {
        const c = rows[0];
        discountAmount = c.type === 'percent'
          ? subtotal * parseFloat(c.value) / 100
          : Math.min(parseFloat(c.value), subtotal);
        appliedCoupon = c.code;
      }
    } catch (_) {}
  }

  const finalAmount = Math.max(0, subtotal - discountAmount);
  const orderRef = genOrderRef();

  try {
    // Verify Minecraft account exists
    const mojangRes = await fetch(`https://api.mojang.com/users/profiles/minecraft/${minecraftUsername}`);
    if (!mojangRes.ok) return res.status(400).json({ error: 'Minecraft account not found.' });

    // Create order
    const { rows: orderRows } = await db.query(
      `INSERT INTO orders (order_ref, minecraft_username, discord_id, amount, coupon_code, discount_amount, payment_method, payment_status, delivery_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending','pending') RETURNING id`,
      [orderRef, minecraftUsername, discordId, finalAmount, appliedCoupon, discountAmount, paymentMethod || 'pending']
    );
    const orderId = orderRows[0].id;

    // Insert order items
    for (const item of req.session.cart) {
      await db.query(
        `INSERT INTO order_items (order_id, product_id, product_name, quantity, price) VALUES ($1,$2,$3,$4,$5)`,
        [orderId, item.productId, item.name, item.quantity || 1, item.price]
      );
    }

    // Increment coupon usage
    if (appliedCoupon) {
      await db.query('UPDATE coupons SET used_count=used_count+1 WHERE code=$1', [appliedCoupon]);
    }

    // Store order in session for payment step
    req.session.pendingOrderId = orderId;
    req.session.pendingOrderRef = orderRef;

    res.json({
      success: true,
      orderId,
      orderRef,
      amount: finalAmount,
      discount: discountAmount,
      message: 'Order created. Proceed to payment.',
    });
  } catch (e) {
    console.error('Checkout error:', e.message);
    res.status(500).json({ error: 'Failed to create order. Please try again.' });
  }
});

// ── Orders: Get by ref ─────────────────────────────────────────────────────────
router.get('/orders/:ref', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT o.*, json_agg(json_build_object('name',oi.product_name,'qty',oi.quantity,'price',oi.price)) AS items
       FROM orders o LEFT JOIN order_items oi ON oi.order_id=o.id
       WHERE o.order_ref=$1 GROUP BY o.id`,
      [req.params.ref]
    );
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });
    res.json(rows[0]);
  } catch { res.status(500).json({ error: 'Unable to fetch order.' }); }
});

// ── Player Order History ───────────────────────────────────────────────────────
router.get('/orders/player/:username', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT o.id, o.order_ref, o.amount, o.payment_status, o.delivery_status, o.created_at,
              json_agg(json_build_object('name',oi.product_name,'qty',oi.quantity,'price',oi.price)) AS items
       FROM orders o LEFT JOIN order_items oi ON oi.order_id=o.id
       WHERE o.minecraft_username ILIKE $1
       GROUP BY o.id ORDER BY o.created_at DESC LIMIT 20`,
      [req.params.username]
    );
    res.json(rows);
  } catch { res.status(500).json({ error: 'Unable to fetch order history.' }); }
});

// ── Payment: Simulate / Mark Paid (for testing without gateway) ───────────────
// In production this endpoint is called by the payment gateway webhook
router.post('/payment/complete', async (req, res) => {
  const { orderRef, transactionId, status } = req.body;
  if (!orderRef) return res.status(400).json({ error: 'orderRef required.' });

  try {
    const payStatus = ['paid','failed'].includes(status) ? status : 'paid';
    const { rows } = await db.query(
      `UPDATE orders SET payment_status=$1, transaction_id=$2, updated_at=NOW() WHERE order_ref=$3 RETURNING *`,
      [payStatus, transactionId || `SIM-${Date.now()}`, orderRef]
    );
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });

    const order = rows[0];
    if (payStatus === 'paid') {
      // Clear cart
      if (req.session) req.session.cart = [];
      // Mark delivery pending → in real setup, a worker picks this up and runs RCON commands
      await db.query(`UPDATE orders SET delivery_status='pending' WHERE order_ref=$1 AND delivery_status='pending'`, [orderRef]);
    }

    res.json({ success: true, order });
  } catch (e) {
    res.status(500).json({ error: 'Failed to update payment.' });
  }
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function cartTotal(cart) {
  if (!cart || !cart.length) return 0;
  return cart.reduce((sum, i) => sum + (parseFloat(i.price) * (i.quantity || 1)), 0);
}

module.exports = router;
