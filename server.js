const express = require('express');
const path = require('path');
const session = require('express-session');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = 5000;

// Trust Replit's proxy so rate limiting works correctly
app.set('trust proxy', 1);

// ── Security ───────────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // SPA loads external resources (fonts, MC assets)
  crossOriginEmbedderPolicy: false,
}));

// ── Body Parsing ───────────────────────────────────────────────────────────────
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// ── Static Files ───────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));

// ── Sessions ───────────────────────────────────────────────────────────────────
app.use(session({
  secret: process.env.SESSION_SECRET || 'velox-mc-secret-change-this',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, maxAge: 24 * 60 * 60 * 1000 }, // 24h
}));

// ── Rate Limiters ──────────────────────────────────────────────────────────────
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' },
});
const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many checkout attempts. Please wait before retrying.' },
});
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts.' },
});

app.use('/api', generalLimiter);
app.use('/api/checkout', checkoutLimiter);
app.use('/api/admin/login', loginLimiter);

// ── Routes ─────────────────────────────────────────────────────────────────────
const apiRoutes      = require('./routes/api');
const adminRoutes    = require('./routes/admin');
const checkoutRoutes = require('./routes/checkout');
const minecraftRoutes = require('./routes/minecraft');

app.use('/api', apiRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', checkoutRoutes);
app.use('/api/minecraft', minecraftRoutes);

// ── Admin Panel ────────────────────────────────────────────────────────────────
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/admin/*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// ── SPA Catch-all ──────────────────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Start ──────────────────────────────────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Velox MC running on http://0.0.0.0:${PORT}`);
});
