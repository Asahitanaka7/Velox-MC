/**
 * Velox MC — Database Initialisation
 * Run once to create all tables and seed default data.
 *
 *   node db-init.js          (or: npm run db:init)
 *
 * Safe to re-run: all DDL uses IF NOT EXISTS and inserts use ON CONFLICT DO NOTHING.
 */

'use strict';

const { pool } = require('./db');

// ── Schema ─────────────────────────────────────────────────────────────────
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_users (
  id            SERIAL PRIMARY KEY,
  username      TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
  id         SERIAL PRIMARY KEY,
  key_hash   TEXT NOT NULL,
  label      TEXT,
  active     BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  slug          TEXT UNIQUE NOT NULL,
  icon          TEXT DEFAULT 'diamond',
  description   TEXT,
  display_order INT DEFAULT 0,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  slug          TEXT UNIQUE NOT NULL,
  description   TEXT,
  category_id   INT REFERENCES categories(id) ON DELETE SET NULL,
  price         NUMERIC(10,2) NOT NULL,
  sale_price    NUMERIC(10,2),
  image_url     TEXT,
  badge         TEXT,
  badge_color   TEXT,
  benefits      JSONB DEFAULT '[]',
  commands      JSONB DEFAULT '[]',
  featured      BOOLEAN DEFAULT FALSE,
  status        TEXT DEFAULT 'active',
  display_order INT DEFAULT 0,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id                 SERIAL PRIMARY KEY,
  order_ref          TEXT UNIQUE NOT NULL,
  minecraft_username TEXT NOT NULL,
  discord_id         TEXT,
  amount             NUMERIC(10,2) NOT NULL,
  coupon_code        TEXT,
  discount_amount    NUMERIC(10,2) DEFAULT 0,
  payment_method     TEXT,
  payment_status     TEXT DEFAULT 'pending',
  delivery_status    TEXT DEFAULT 'pending',
  transaction_id     TEXT,
  created_at         TIMESTAMPTZ DEFAULT NOW(),
  updated_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id           SERIAL PRIMARY KEY,
  order_id     INT REFERENCES orders(id) ON DELETE CASCADE,
  product_id   INT,
  product_name TEXT NOT NULL,
  quantity     INT DEFAULT 1,
  price        NUMERIC(10,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS coupons (
  id           SERIAL PRIMARY KEY,
  code         TEXT UNIQUE NOT NULL,
  type         TEXT NOT NULL,
  value        NUMERIC(10,2) NOT NULL,
  min_purchase NUMERIC(10,2) DEFAULT 0,
  max_uses     INT,
  used_count   INT DEFAULT 0,
  expires_at   TIMESTAMPTZ,
  active       BOOLEAN DEFAULT TRUE,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS news (
  id           SERIAL PRIMARY KEY,
  title        TEXT NOT NULL,
  slug         TEXT UNIQUE NOT NULL,
  excerpt      TEXT,
  content      TEXT,
  thumbnail    TEXT,
  author       TEXT DEFAULT 'VeloxAdmin',
  category     TEXT DEFAULT 'update',
  tags         JSONB DEFAULT '[]',
  published_at TIMESTAMPTZ DEFAULT NOW(),
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS announcements (
  id         SERIAL PRIMARY KEY,
  title      TEXT NOT NULL,
  content    TEXT NOT NULL,
  priority   TEXT DEFAULT 'medium',
  icon       TEXT DEFAULT 'bell',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  description TEXT,
  type        TEXT DEFAULT 'pvp',
  prize       TEXT,
  slots       INT,
  slots_left  INT,
  icon        TEXT DEFAULT 'compass',
  starts_at   TIMESTAMPTZ,
  ends_at     TIMESTAMPTZ,
  active      BOOLEAN DEFAULT TRUE,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leaderboards (
  id         SERIAL PRIMARY KEY,
  type       TEXT NOT NULL,
  rank       INT NOT NULL,
  username   TEXT NOT NULL,
  value      BIGINT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(type, rank)
);

CREATE TABLE IF NOT EXISTS player_stats (
  id           SERIAL PRIMARY KEY,
  uuid         TEXT UNIQUE NOT NULL,
  username     TEXT NOT NULL,
  current_rank TEXT,
  playtime     INT DEFAULT 0,
  kills        INT DEFAULT 0,
  deaths       INT DEFAULT 0,
  hearts       INT DEFAULT 20,
  level        INT DEFAULT 1,
  wealth       BIGINT DEFAULT 0,
  vote_count   INT DEFAULT 0,
  online       BOOLEAN DEFAULT FALSE,
  join_date    TIMESTAMPTZ,
  last_seen    TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vote_sites (
  id       SERIAL PRIMARY KEY,
  name     TEXT NOT NULL,
  url      TEXT NOT NULL,
  reward   TEXT,
  cooldown TEXT DEFAULT '24h',
  active   BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS staff_applications (
  id                 SERIAL PRIMARY KEY,
  minecraft_username TEXT NOT NULL,
  discord_username   TEXT NOT NULL,
  age                INT,
  role               TEXT,
  timezone           TEXT,
  experience         TEXT,
  why_choose_you     TEXT,
  agreed_to_terms    BOOLEAN DEFAULT FALSE,
  country            TEXT,
  previous_servers   TEXT,
  portfolio          TEXT,
  additional_info    TEXT,
  status             TEXT DEFAULT 'pending',
  created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id                 SERIAL PRIMARY KEY,
  minecraft_username TEXT NOT NULL,
  discord_id         TEXT NOT NULL,
  subject            TEXT,
  message            TEXT NOT NULL,
  status             TEXT DEFAULT 'new',
  created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS faq (
  id            SERIAL PRIMARY KEY,
  question      TEXT NOT NULL,
  answer        TEXT NOT NULL,
  category      TEXT DEFAULT 'general',
  display_order INT DEFAULT 0,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wiki (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  slug        TEXT UNIQUE NOT NULL,
  category    TEXT,
  icon        TEXT DEFAULT 'book',
  description TEXT,
  content     TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gallery (
  id            SERIAL PRIMARY KEY,
  title         TEXT,
  image_url     TEXT NOT NULL,
  display_order INT DEFAULT 0
);

CREATE TABLE IF NOT EXISTS changelog (
  id         SERIAL PRIMARY KEY,
  version    TEXT NOT NULL,
  date       TEXT NOT NULL,
  changes    JSONB DEFAULT '[]',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
`;

// ── Seed data (parameterised queries — safe to re-run) ───────────────────────
async function seed(client) {
  // Settings
  const settingsRows = [
    ['java_ip',          'velox.mcsh.io'],
    ['java_port',        '25565'],
    ['bedrock_ip',       'velox.mcsh.io'],
    ['bedrock_port',     '19132'],
    ['discord_url',      'https://discord.gg/p8Bpncsfyz'],
    ['whatsapp_number',  '+919311723941'],
    ['instagram_handle', '@veloxmc.io'],
    ['discord_members',  '0'],
    ['total_votes',      '0'],
    ['weekly_events',    '3'],
    ['site_name',        'Velox MC'],
    ['site_tagline',     'Forge Your Legacy'],
    ['maintenance_mode', 'false'],
    ['store_enabled',    'true'],
    ['max_cart_items',   '10'],
    ['currency_symbol',  '$'],
    ['currency_code',    'USD'],
  ];
  for (const [k, v] of settingsRows) {
    await client.query(
      'INSERT INTO settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING',
      [k, v]
    );
  }

  // Categories
  const cats = [
    ['Ranks',      'ranks',      'nether_star',   'Permanent ranks with exclusive perks',  1],
    ['Crate Keys', 'crate-keys', 'tripwire_hook', 'Open crates for rare loot',             2],
    ['Prefixes',   'prefixes',   'feather',       'Custom chat prefixes',                  3],
    ['Bundles',    'bundles',    'chest',          'Value bundles with multiple items',     4],
    ['Cosmetics',  'cosmetics',  'ender_eye',     'Visual cosmetic perks',                 5],
    ['Pets',       'pets',       'slime_ball',    'Companion pets',                        6],
    ['Particles',  'particles',  'blaze_powder',  'Particle effects',                      7],
  ];
  for (const [name, slug, icon, description, display_order] of cats) {
    await client.query(
      'INSERT INTO categories (name,slug,icon,description,display_order) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING',
      [name, slug, icon, description, display_order]
    );
  }

  // Helper: get category ID
  const catId = async (slug) => {
    const { rows } = await client.query('SELECT id FROM categories WHERE slug=$1', [slug]);
    return rows[0]?.id || null;
  };

  // Products
  const products = [
    {
      name:'Member Rank', slug:'member-rank', cat:'ranks', price:2.99, sale:null,
      img:'oak_sign', badge:null, badgeColor:null, featured:false, order:1,
      desc:'The starting rank for all Velox MC players. Get a colorful prefix and basic perks.',
      benefits:['Colored chat prefix','2x vote rewards','Access to /nick','5 homes'],
      commands:['lp user %player% parent add member','eco give %player% 500'],
    },
    {
      name:'Knight Rank', slug:'knight-rank', cat:'ranks', price:7.99, sale:null,
      img:'iron_sword', badge:'POPULAR', badgeColor:'#00d4aa', featured:true, order:2,
      desc:'Climb the ranks and become a Knight. Unlock more homes and special commands.',
      benefits:['Knight prefix in chat','10 homes','Access to /fly in spawn','3x vote rewards','$1000 starting cash'],
      commands:['lp user %player% parent add knight','eco give %player% 1000'],
    },
    {
      name:'Legend Rank', slug:'legend-rank', cat:'ranks', price:14.99, sale:11.99,
      img:'diamond', badge:'BEST VALUE', badgeColor:'#f0c040', featured:true, order:3,
      desc:'The elite rank. Exclusive prefix, fly everywhere, custom join message and more.',
      benefits:['Legend prefix in chat','Fly anywhere on the server','Custom join message','20 homes','5x vote rewards','$5000 starting cash','Access to /speed','/hat command'],
      commands:['lp user %player% parent add legend','eco give %player% 5000','essentials:fly %player%'],
    },
    {
      name:'God Rank', slug:'god-rank', cat:'ranks', price:24.99, sale:19.99,
      img:'nether_star', badge:'🔥 HOT', badgeColor:'#ef4444', featured:true, order:4,
      desc:'The highest rank on Velox MC. Absolute power, exclusive commands and VIP access.',
      benefits:['God prefix in chat','All Legend perks','Unlimited homes','God mode command','Priority queue','Custom particle effects','VIP Discord role','$15000 starting cash'],
      commands:['lp user %player% parent add god','eco give %player% 15000','essentials:fly %player%','essentials:god %player%'],
    },
    {
      name:'Common Key', slug:'common-key', cat:'crate-keys', price:1.99, sale:null,
      img:'tripwire_hook', badge:null, badgeColor:null, featured:false, order:1,
      desc:'Open a Common Crate for a chance to win coins, items, and more.',
      benefits:['Random common loot','Coins reward','Item rewards'],
      commands:['crate key give %player% common 1'],
    },
    {
      name:'Rare Key', slug:'rare-key', cat:'crate-keys', price:3.99, sale:null,
      img:'tripwire_hook', badge:null, badgeColor:null, featured:false, order:2,
      desc:'Open a Rare Crate. Better odds for rare items and large coin rewards.',
      benefits:['Rare item pool','Large coin rewards','Rare armor pieces'],
      commands:['crate key give %player% rare 1'],
    },
    {
      name:'Legendary Key', slug:'legendary-key', cat:'crate-keys', price:7.99, sale:5.99,
      img:'tripwire_hook', badge:'SALE', badgeColor:'#7c4df0', featured:false, order:3,
      desc:'Open a Legendary Crate for the rarest items on the server.',
      benefits:['Legendary item pool','Custom weapons','Huge coin rewards','Rank upgrade chance'],
      commands:['crate key give %player% legendary 1'],
    },
    {
      name:'Dragon Key Bundle', slug:'dragon-key-bundle', cat:'crate-keys', price:19.99, sale:15.99,
      img:'nether_star', badge:'BUNDLE', badgeColor:'#f0c040', featured:false, order:4,
      desc:'Get 5 Dragon Crate Keys at a discounted price.',
      benefits:['5x Dragon Crate Keys','Dragon exclusive loot','Netherite items','God-tier rewards'],
      commands:['crate key give %player% dragon 5'],
    },
    {
      name:'Elite Bundle', slug:'elite-bundle', cat:'bundles', price:34.99, sale:27.99,
      img:'chest', badge:'⚡ MEGA DEAL', badgeColor:'#f0c040', featured:true, order:1,
      desc:'The ultimate value bundle. Legend Rank + 3 Legendary Keys + $10k in-game.',
      benefits:['Legend Rank included','3x Legendary Crate Keys','$10,000 in-game cash','Elite Bundle title','All Legend perks'],
      commands:['lp user %player% parent add legend','eco give %player% 10000','crate key give %player% legendary 3'],
    },
    {
      name:'Starter Bundle', slug:'starter-bundle', cat:'bundles', price:12.99, sale:9.99,
      img:'chest', badge:'STARTER', badgeColor:'#00d4aa', featured:false, order:2,
      desc:'Perfect for new players. Knight Rank + 5 Common Keys + $2k in-game cash.',
      benefits:['Knight Rank included','5x Common Crate Keys','$2,000 in-game cash','Starter title'],
      commands:['lp user %player% parent add knight','eco give %player% 2000','crate key give %player% common 5'],
    },
  ];
  for (const p of products) {
    const cid = await catId(p.cat);
    await client.query(
      `INSERT INTO products
        (name,slug,description,category_id,price,sale_price,image_url,badge,badge_color,
         benefits,commands,featured,status,display_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active',$13)
       ON CONFLICT (slug) DO NOTHING`,
      [p.name, p.slug, p.desc, cid, p.price, p.sale, p.img, p.badge, p.badgeColor,
       JSON.stringify(p.benefits), JSON.stringify(p.commands), p.featured, p.order]
    );
  }

  // News
  const newsItems = [
    {
      title:'Velox MC Grand Launch — Season 1 Begins!',
      slug:'grand-launch-season-1',
      excerpt:'The wait is over! Velox MC officially opens its doors. Join thousands of players on the premier Lifesteal server.',
      content:'Welcome to Velox MC — the ultimate Lifesteal Minecraft experience. Season 1 is live with custom dungeons, bosses, skills, and a balanced economy. Connect at velox.mcsh.io on Java 1.8–26.2 or Bedrock.',
      thumbnail:'nether_star', author:'VeloxAdmin', category:'announcement',
      tags:['launch','announcement','lifesteal'], daysAgo: 2,
    },
    {
      title:'New Dragon Crate — Legendary Loot Inside',
      slug:'dragon-crate-launch',
      excerpt:'Introducing the Dragon Crate — our most powerful crate yet. Netherite gear, God Rank upgrades, and massive coin rewards await.',
      content:'The Dragon Crate is now available in the store. Each key gives you a shot at Netherite weapons, God Rank trial, 50,000 coins, and exclusive Dragon cosmetics.',
      thumbnail:'nether_star', author:'VeloxAdmin', category:'update',
      tags:['crates','store','loot'], daysAgo: 5,
    },
    {
      title:'PvP Tournament — $500 Prize Pool',
      slug:'pvp-tournament-s1',
      excerpt:'1v1 elimination bracket. 64 players. One champion. Sign up now on Discord.',
      content:'Velox MC is hosting its first official PvP Tournament with a $500 prize pool. Format: 1v1 elimination, best of 3. Sign up on Discord before spots fill.',
      thumbnail:'netherite_sword', author:'VeloxAdmin', category:'event',
      tags:['pvp','tournament','event'], daysAgo: 1,
    },
  ];
  for (const n of newsItems) {
    const pubAt = new Date(Date.now() - n.daysAgo * 86400000).toISOString();
    await client.query(
      `INSERT INTO news (title,slug,excerpt,content,thumbnail,author,category,tags,published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (slug) DO NOTHING`,
      [n.title, n.slug, n.excerpt, n.content, n.thumbnail, n.author, n.category,
       JSON.stringify(n.tags), pubAt]
    );
  }

  // Announcements
  const anns = [
    ['🎉 Season 1 is LIVE!', 'Velox MC Season 1 is officially open. Connect at velox.mcsh.io and forge your legacy! All players start fresh with equal footing.', 'high', 'nether_star'],
    ['🏆 PvP Tournament Announced', 'Sign up for the Season 1 PvP Tournament on Discord. $500 prize pool. Limited spots!', 'medium', 'netherite_sword'],
    ['⚡ Double XP Weekend', 'This weekend only — ALL skills gain XP 2x faster. Log in and grind!', 'medium', 'experience_bottle'],
  ];
  for (const [title, content, priority, icon] of anns) {
    await client.query(
      'INSERT INTO announcements (title,content,priority,icon) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [title, content, priority, icon]
    );
  }

  // Events
  const eventsData = [
    {
      title:'Season 1 PvP Tournament',
      desc:'1v1 elimination bracket. 64 players. Win cash prizes and in-game rewards. Sign up on Discord!',
      type:'pvp', prize:'$500 + God Rank', slots:64, slotsLeft:48, icon:'netherite_sword',
      startsInDays:3, endsInDays:4,
    },
    {
      title:'Double XP Weekend',
      desc:'All skills gain XP 2x faster this weekend. Perfect time to level up Mining, Combat, and Farming!',
      type:'boost', prize:'2x XP for all skills', slots:null, slotsLeft:null, icon:'experience_bottle',
      startsInDays:1, endsInDays:3,
    },
    {
      title:'Dragon Boss Hunt',
      desc:'Team up with other players to defeat the Dragon Boss. The team that lands the final blow wins exclusive loot.',
      type:'pvp', prize:'Dragon Crate Keys x10 + 50,000 coins', slots:20, slotsLeft:14, icon:'nether_star',
      startsInDays:7, endsInDays:null,
    },
  ];
  for (const e of eventsData) {
    const startsAt = new Date(Date.now() + e.startsInDays * 86400000).toISOString();
    const endsAt   = e.endsInDays ? new Date(Date.now() + e.endsInDays * 86400000).toISOString() : null;
    await client.query(
      `INSERT INTO events (title,description,type,prize,slots,slots_left,icon,starts_at,ends_at,active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true) ON CONFLICT DO NOTHING`,
      [e.title, e.desc, e.type, e.prize, e.slots, e.slotsLeft, e.icon, startsAt, endsAt]
    );
  }

  // Vote sites
  const voteSites = [
    ['Minecraft-Server.net', 'https://minecraft-server.net/vote/velox-mc', '1x Rare Key + 500 coins', '24h'],
    ['TopG.org',             'https://topg.org/minecraft-servers/server-velox-mc', '1x Common Key + 200 coins', '12h'],
    ['Minecraft-MP.com',     'https://minecraft-mp.com/server/velox-mc/vote', '300 coins + 1 Vote Token', '24h'],
    ['PlanetMinecraft',      'https://planetminecraft.com/server/velox-mc', '1x Common Key + XP Boost', '24h'],
  ];
  for (const [name, url, reward, cooldown] of voteSites) {
    await client.query(
      'INSERT INTO vote_sites (name,url,reward,cooldown,active) VALUES ($1,$2,$3,$4,true) ON CONFLICT DO NOTHING',
      [name, url, reward, cooldown]
    );
  }

  // FAQ
  const faqs = [
    ['How do I join the server?',        'Java players connect with IP: velox.mcsh.io:25565 (versions 1.8–26.2). Bedrock players use velox.mcsh.io:19132. No whitelist — just join and play!', 'general',   1],
    ['What is Lifesteal?',               "In Lifesteal, killing a player steals 1 heart from them. Your max HP grows with each kill. Fall to 0 hearts and you're eliminated from the season.", 'gameplay',  2],
    ['How do I buy a rank?',             'Visit the Store page, pick a rank, add it to cart, and proceed to checkout. Enter your Minecraft username — ranks are delivered automatically after payment.', 'store', 3],
    ['How long does rank delivery take?','Ranks are delivered automatically within minutes after payment is confirmed. If you do not receive it within 10 minutes, open a ticket in our Discord.', 'store',    4],
    ['Can I get a refund?',              'We offer refunds within 48 hours if the rank was not delivered. Contact us on Discord with your order reference number.', 'store',                              5],
    ['How do I vote?',                   'Go to the Vote page, save your Minecraft username, then click Vote Now on each site. Rewards are delivered in-game automatically.', 'general',                  6],
    ['How do I apply for staff?',        'Go to the Staff Application page, fill in the form completely, and submit. Our team reviews applications within 7 days.', 'community',                          7],
    ['What are the server rules?',       'No hacking, exploitation, racism, or harassment. Respect all players and staff. Full rules are posted in our Discord server.', 'general',                       8],
    ['How does the economy work?',       'Earn coins by killing players, voting, completing quests, and selling items at the market. Spend coins at player shops.', 'gameplay',                           9],
    ['Is the server cracked?',           'No — Velox MC requires a paid Minecraft Java account. Bedrock players connect with their Microsoft account.', 'general',                                       10],
  ];
  for (const [question, answer, category, display_order] of faqs) {
    await client.query(
      'INSERT INTO faq (question,answer,category,display_order) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [question, answer, category, display_order]
    );
  }

  // Wiki
  const wikiArticles = [
    ['Getting Started',       'getting-started',     'basics',    'oak_sign',        'Everything a new player needs to know.',               'Connect using velox.mcsh.io. Type /help in game. Join our Discord for support.'],
    ['Lifesteal Mechanics',   'lifesteal-mechanics', 'gameplay',  'totem_of_undying','How the Lifesteal system works.',                      'Killing a player steals 1 heart from them. Fall to 0 hearts and you are eliminated.'],
    ['Economy Guide',         'economy-guide',       'economy',   'gold_ingot',      'How to earn and spend coins on Velox MC.',             'Earn coins by voting, killing players, completing quests, and selling at the market.'],
    ['PvP Tips & Tricks',     'pvp-tips',            'pvp',       'netherite_sword', 'Dominate the battlefield with these strategies.',       'Strafe while fighting. Use golden apples in extended fights. Keep Ender Pearls for escapes.'],
    ['Ranks & Perks',         'ranks-perks',         'ranks',     'nether_star',     'All ranks and what each includes.',                    'Member: Basic perks. Knight: Fly in spawn. Legend: Fly anywhere. God: Max perks.'],
    ['Dungeons Guide',        'dungeons-guide',      'pve',       'bricks',          'How to find and conquer custom dungeons.',              'Dungeons are located across the map. Use a Dungeon Compass to locate the nearest one.'],
  ];
  for (const [title, slug, category, icon, description, content] of wikiArticles) {
    await client.query(
      'INSERT INTO wiki (title,slug,category,icon,description,content) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (slug) DO NOTHING',
      [title, slug, category, icon, description, content]
    );
  }

  // Changelog
  const clogs = [
    ['1.0.0', '2026-08-01', ['Server launch — Season 1 begins!','Lifesteal game mode enabled','Custom dungeons added: Forest, Nether, Dragon','Economy system launched with player shops','Voting rewards system activated','All starter ranks available in store']],
    ['1.0.1', '2026-08-02', ['Fixed Lifesteal heart calculation on edge cases','Improved dungeon loot tables','Added Dragon Crate to store','Performance optimisations for large player counts','Fixed rank delivery delay']],
  ];
  for (const [version, date, changes] of clogs) {
    await client.query(
      'INSERT INTO changelog (version,date,changes) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [version, date, JSON.stringify(changes)]
    );
  }

  console.log('  ✓ settings, categories, products, news, announcements,');
  console.log('    events, vote sites, FAQ, wiki, changelog — all seeded');
}

// ── Run ───────────────────────────────────────────────────────────────────────
async function main() {
  const client = await pool.connect();
  try {
    console.log('🔧  Creating schema…');
    await client.query(SCHEMA);
    console.log('✅  Schema ready\n🌱  Seeding default data…');
    await seed(client);
    console.log('✅  Seed complete\n🚀  Database initialised successfully');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(err => {
  console.error('❌  db-init failed:', err.message);
  process.exit(1);
});
