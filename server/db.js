const Database = require('better-sqlite3')
const path = require('path')

const DB_PATH = path.join(__dirname, 'data.db')
const db = new Database(DB_PATH)

db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

// ── Schema ──

// Helper to run DB migration scripts
function runMigrations(db) {
  // ── Migration 1: Add 'gift' type to notifications CHECK ──
  let tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='notifications'").get();
  if (tableInfo && !tableInfo.sql.includes("'gift'")) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS notifications_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        from_user_id INTEGER NOT NULL REFERENCES users(id),
        type TEXT NOT NULL CHECK(type IN ('like','reply','follow','share','retweet','gift')),
        post_id INTEGER,
        post_preview TEXT DEFAULT '',
        is_read INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );
    `);
    db.exec('INSERT INTO notifications_new SELECT * FROM notifications;');
    db.exec('DROP TABLE notifications;');
    db.exec('ALTER TABLE notifications_new RENAME TO notifications;');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);');
    console.log('Migrated notifications table: added gift type');
  }

  // ── Migration 2: Add 'system' type + FK on post_id (P0 fix) ──
  tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='notifications'").get();
  const hasSystemType = tableInfo && tableInfo.sql.includes("'system'")
  const hasPostFK = tableInfo && tableInfo.sql.includes('REFERENCES posts(id)')
  if (!hasSystemType || !hasPostFK) {
    // ⭐ Nullify any dangling post_id refs before adding FK
    db.exec("UPDATE notifications SET post_id = NULL WHERE post_id IS NOT NULL AND post_id NOT IN (SELECT id FROM posts)")
    db.exec(`
      CREATE TABLE IF NOT EXISTS notifications_new2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        from_user_id INTEGER NOT NULL REFERENCES users(id),
        type TEXT NOT NULL CHECK(type IN ('like','reply','follow','share','retweet','gift','system')),
        post_id INTEGER REFERENCES posts(id),
        post_preview TEXT DEFAULT '',
        is_read INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      );
    `);
    db.exec('INSERT INTO notifications_new2 SELECT * FROM notifications;');
    db.exec('DROP TABLE notifications;');
    db.exec('ALTER TABLE notifications_new2 RENAME TO notifications;');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);');
    console.log('Migrated notifications: added system type + post_id FK');
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin','provincial','city','user')),
    phone TEXT DEFAULT '',
    phone_verified_at TEXT DEFAULT NULL,
    province TEXT DEFAULT '',
    city TEXT DEFAULT '',
    bio TEXT DEFAULT '',
    user_type TEXT DEFAULT '',
    avatar TEXT DEFAULT NULL,
    resume TEXT DEFAULT '{}',
    institution_info TEXT DEFAULT '{}',
    show_resume INTEGER DEFAULT 0,
    show_hiring INTEGER DEFAULT 0,
    job_seek TEXT DEFAULT NULL,
    recruit_post TEXT DEFAULT NULL,
    permissions TEXT DEFAULT '{}',
    expires_at TEXT DEFAULT NULL,
    is_active INTEGER DEFAULT 1,
    -- 实名认证
    real_name TEXT DEFAULT NULL,
    id_card_hash TEXT DEFAULT NULL,
    id_card_last4 TEXT DEFAULT NULL,
    verified_at TEXT DEFAULT NULL,
    verification_method TEXT DEFAULT NULL,
    aiCredits INTEGER DEFAULT 3,
    aiPlan TEXT DEFAULT 'free',
    aiUsageToday INTEGER DEFAULT 0,
    aiUsageDate TEXT DEFAULT '',
    aiCreditsResetMonth TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    company TEXT NOT NULL,
    location TEXT DEFAULT '',
    salary TEXT DEFAULT '',
    type TEXT DEFAULT '全职' CHECK(type IN ('全职','兼职','实习','远程')),
    description TEXT DEFAULT '',
    requirements TEXT DEFAULT '',
    contact TEXT DEFAULT '',
    poster_id INTEGER NOT NULL,
    poster_name TEXT DEFAULT '',
    status TEXT DEFAULT 'open' CHECK(status IN ('open','closed')),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (poster_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS job_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    applicant_id INTEGER NOT NULL,
    applicant_name TEXT DEFAULT '',
    message TEXT DEFAULT '',
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (job_id) REFERENCES jobs(id),
    FOREIGN KEY (applicant_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL,
    receiver_id INTEGER NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    is_read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (sender_id) REFERENCES users(id),
    FOREIGN KEY (receiver_id) REFERENCES users(id)
  );
  CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
  CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id);
  CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id);

  CREATE TABLE IF NOT EXISTS video_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    script TEXT DEFAULT '',
    style TEXT DEFAULT '真实风格',
    backend TEXT DEFAULT 'mock',
    status TEXT DEFAULT 'draft' CHECK(status IN ('draft','generating','completed','failed')),
    video_url TEXT DEFAULT '',
    cover_url TEXT DEFAULT '',
    duration INTEGER DEFAULT 30,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS user_coins (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    coins INTEGER DEFAULT 0,
    total_earned INTEGER DEFAULT 0,
    total_spent INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS coin_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount INTEGER NOT NULL,
    balance_after INTEGER DEFAULT 0,
    type TEXT NOT NULL CHECK(type IN ('earn','spend','admin_adjust','signin','post','like_reward')),
    reason TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS coin_shop_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    price INTEGER NOT NULL,
    category TEXT DEFAULT 'general',
    image_url TEXT DEFAULT '',
    sort_order INTEGER DEFAULT 0,
    is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS recharge_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    order_no TEXT UNIQUE NOT NULL,
    amount REAL NOT NULL,
    coins INTEGER NOT NULL,
    payment_method TEXT DEFAULT 'alipay',
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','paid','cancelled')),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    content TEXT NOT NULL DEFAULT '',
    images TEXT DEFAULT '[]',
    video_url TEXT DEFAULT '',
    post_type TEXT DEFAULT 'post',
    article_title TEXT DEFAULT '',
    article_html TEXT DEFAULT '',
    likes INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    shares INTEGER DEFAULT 0,
    bookmarks_count INTEGER DEFAULT 0,
    retweets_count INTEGER DEFAULT 0,
    share_cost INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id);
  CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);

  CREATE TABLE IF NOT EXISTS article_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    url TEXT NOT NULL UNIQUE,
    review_status TEXT NOT NULL DEFAULT 'approved' CHECK(review_status IN ('approved','rejected')),
    post_id INTEGER REFERENCES posts(id),
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_article_assets_user ON article_assets(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    from_user_id INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL CHECK(type IN ('like','reply','follow','share','retweet','gift')),
    post_id INTEGER,
    post_preview TEXT DEFAULT '',
    is_read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);

  -- 帖子互动表 (显式 Schema — 之前只在运行时自动创建)
  CREATE TABLE IF NOT EXISTS post_likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    post_id INTEGER NOT NULL REFERENCES posts(id),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(user_id, post_id)
  );
  CREATE INDEX IF NOT EXISTS idx_post_likes_user ON post_likes(user_id);
  CREATE INDEX IF NOT EXISTS idx_post_likes_post ON post_likes(post_id);

  CREATE TABLE IF NOT EXISTS post_bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    post_id INTEGER NOT NULL REFERENCES posts(id),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(user_id, post_id)
  );
  CREATE INDEX IF NOT EXISTS idx_post_bookmarks_user ON post_bookmarks(user_id);

  CREATE TABLE IF NOT EXISTS post_retweets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    post_id INTEGER NOT NULL REFERENCES posts(id),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(user_id, post_id)
  );

  CREATE TABLE IF NOT EXISTS post_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES posts(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_post_replies_post ON post_replies(post_id);

  -- 关注关系
  CREATE TABLE IF NOT EXISTS follows (
    follower_id INTEGER NOT NULL REFERENCES users(id),
    following_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    PRIMARY KEY (follower_id, following_id)
  );

  -- 审计日志 — 合规要求（网安法第21条：日志留存≥6个月）
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id INTEGER,
    content_snapshot TEXT,
    ip_address TEXT,
    user_agent TEXT,
    metadata TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
  CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

  -- 举报与审核
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER NOT NULL REFERENCES users(id),
    target_type TEXT NOT NULL CHECK(target_type IN ('post','user','comment')),
    target_id INTEGER NOT NULL,
    reason TEXT DEFAULT '',
    status TEXT DEFAULT 'pending' CHECK(status IN ('pending','resolved','dismissed')),
    handled_by INTEGER REFERENCES users(id),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    handled_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);

  -- 推送订阅 (Web Push)
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(user_id, endpoint)
  );
  CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);

  CREATE TABLE IF NOT EXISTS auth_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    refresh_token_hash TEXT UNIQUE NOT NULL,
    user_agent TEXT DEFAULT '',
    ip_address TEXT DEFAULT '',
    expires_at TEXT NOT NULL,
    revoked_at TEXT DEFAULT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_hash ON auth_sessions(refresh_token_hash);

  CREATE TABLE IF NOT EXISTS media_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES posts(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    input_path TEXT NOT NULL,
    output_url TEXT DEFAULT '',
    poster_url TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','completed','failed')),
    error TEXT DEFAULT '',
    attempts INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    started_at TEXT DEFAULT NULL,
    completed_at TEXT DEFAULT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_media_jobs_status ON media_jobs(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_media_jobs_post ON media_jobs(post_id);

  CREATE TABLE IF NOT EXISTS creator_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    preview_url TEXT DEFAULT '',
    content TEXT DEFAULT '',
    ai_generated INTEGER DEFAULT 1,
    dicom_source TEXT DEFAULT 'viewport-screenshot',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_creator_assets_user ON creator_assets(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS ai_call_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    action TEXT NOT NULL,
    credits INTEGER NOT NULL DEFAULT 0,
    success INTEGER DEFAULT 0,
    status_code INTEGER DEFAULT NULL,
    duration_ms INTEGER DEFAULT 0,
    error_code TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_ai_call_logs_user ON ai_call_logs(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS ai_generated_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    template_id TEXT NOT NULL DEFAULT '',
    preview_url TEXT DEFAULT '',
    thumbnail_url TEXT DEFAULT '',
    content TEXT DEFAULT '',
    provider TEXT NOT NULL DEFAULT '',
    credits_used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_ai_generated_assets_user ON ai_generated_assets(user_id, created_at DESC);

  -- ── Imaging cases (CBCT/DICOM desktop client) ──
  CREATE TABLE IF NOT EXISTS imaging_cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    local_case_id TEXT NOT NULL,
    series_uid TEXT DEFAULT '',
    series_description TEXT DEFAULT '',
    modality TEXT DEFAULT '',
    rows INTEGER DEFAULT 0,
    cols INTEGER DEFAULT 0,
    slice_count INTEGER DEFAULT 0,
    pixel_spacing TEXT DEFAULT '',
    slice_thickness REAL DEFAULT 0,
    manufacturer TEXT DEFAULT '',
    visibility TEXT DEFAULT 'private' CHECK(visibility IN ('private','shared')),
    source TEXT DEFAULT 'pc_client',
    anonymized INTEGER DEFAULT 1,
    metadata_json TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_imaging_cases_user ON imaging_cases(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS imaging_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES imaging_cases(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    asset_type TEXT NOT NULL CHECK(asset_type IN ('dicom_cover','cbct_slice','cbct_mpr','cbct_3d','cbct_measurement','cbct_canal')),
    url TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT DEFAULT '',
    metadata_json TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_imaging_assets_case ON imaging_assets(case_id);

  CREATE TABLE IF NOT EXISTS imaging_measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES imaging_cases(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    measurement_type TEXT NOT NULL CHECK(measurement_type IN ('length','angle','roi_area')),
    value REAL NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'mm',
    points_json TEXT NOT NULL DEFAULT '[]',
    label TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_imaging_measurements_case ON imaging_measurements(case_id);

  CREATE TABLE IF NOT EXISTS imaging_nerve_canals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES imaging_cases(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    side TEXT NOT NULL CHECK(side IN ('left','right')),
    points_json TEXT NOT NULL DEFAULT '[]',
    interpolated_points_json TEXT DEFAULT '[]',
    radius REAL DEFAULT 1.5,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_imaging_canals_case ON imaging_nerve_canals(case_id);

  -- Full-text search (FTS5)
  CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(content, user_name, user_handle, content=posts, content_rowid=id);
  CREATE TRIGGER IF NOT EXISTS posts_fts_insert AFTER INSERT ON posts BEGIN
    INSERT INTO posts_fts(rowid, content, user_name, user_handle)
    SELECT p.id, p.content, COALESCE(u.display_name, ''), COALESCE(u.username, '')
    FROM posts p LEFT JOIN users u ON p.user_id = u.id WHERE p.id = new.id;
  END;
  CREATE TRIGGER IF NOT EXISTS posts_fts_delete AFTER DELETE ON posts BEGIN
    INSERT INTO posts_fts(posts_fts, rowid, content, user_name, user_handle) VALUES('delete', old.id, old.content, '', '');
  END;
  -- Populate FTS index from existing posts (idempotent)
  INSERT OR IGNORE INTO posts_fts(rowid, content, user_name, user_handle)
    SELECT p.id, p.content, COALESCE(u.display_name, ''), COALESCE(u.username, '')
    FROM posts p LEFT JOIN users u ON p.user_id = u.id;
`)

// Run schema migrations
runMigrations(db)

// ── Post visibility migration (public / self) ──
;(function runVisibilityMigration() {
  const cols = db.prepare("PRAGMA table_info(posts)").all().map(c => c.name)
  if (!cols.includes('visibility')) {
    db.exec("ALTER TABLE posts ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','self'))")
    db.exec("CREATE INDEX IF NOT EXISTS idx_posts_visibility ON posts(visibility)")
    console.log('Migrated posts: added visibility column')
  }
})()

// ── IM System Migration (Phase 1: Conversations, Message types, Receipts) ──
;(function runImMigrations() {
  // 1. Conversations table
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'direct' CHECK(type IN ('direct','group','case_consultation','system')),
      title TEXT DEFAULT '',
      avatar TEXT DEFAULT NULL,
      created_by_id INTEGER NOT NULL REFERENCES users(id),
      last_message_id INTEGER,
      last_message_at TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_conversations_type ON conversations(type);
    CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);
  `)

  // 2. Conversation members
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversation_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),
      muted INTEGER DEFAULT 0,
      pinned INTEGER DEFAULT 0,
      last_read_message_id INTEGER DEFAULT 0,
      last_read_at TEXT,
      joined_at TEXT DEFAULT (datetime('now','localtime')),
      left_at TEXT,
      UNIQUE(conversation_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_convmembers_user ON conversation_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_convmembers_conv ON conversation_members(conversation_id);
  `)

  // 3. Expand messages table with IM fields
  const msgCols = [
    'client_message_id TEXT DEFAULT NULL',
    'type TEXT NOT NULL DEFAULT \'text\'',
    'body TEXT DEFAULT \'\'',
    'payload TEXT DEFAULT \'{}\'',
    'reply_to_message_id INTEGER REFERENCES messages(id)',
    'status TEXT DEFAULT \'sent\' CHECK(status IN (\'sending\',\'sent\',\'delivered\',\'read\',\'failed\',\'revoked\'))',
    'revoked_at TEXT DEFAULT NULL',
    'deleted_at TEXT DEFAULT NULL',
    'conversation_id INTEGER REFERENCES conversations(id)',
  ]
  for (const col of msgCols) {
    try { db.exec(`ALTER TABLE messages ADD COLUMN ${col}`) } catch {}
  }
  // Add missing indexes
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at)') } catch {}
  try { db.exec('CREATE INDEX IF NOT EXISTS idx_messages_client_id ON messages(client_message_id) WHERE client_message_id IS NOT NULL') } catch {}

  // 4. Message receipts
  db.exec(`
    CREATE TABLE IF NOT EXISTS message_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      delivered_at TEXT,
      read_at TEXT,
      UNIQUE(message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_receipts_message ON message_receipts(message_id);
    CREATE INDEX IF NOT EXISTS idx_receipts_user ON message_receipts(user_id);
  `)

  // 5. Expand imaging_cases with privacy and patient snapshot
  const caseCols = [
    'privacy_mode TEXT DEFAULT \'anonymous\' CHECK(privacy_mode IN (\'anonymous\',\'alias\',\'full\'))',
    'patient_snapshot TEXT DEFAULT NULL',
    'cover_asset_id TEXT DEFAULT NULL',
    'source TEXT DEFAULT \'desktop_client\'',
  ]
  for (const col of caseCols) {
    try { db.exec(`ALTER TABLE imaging_cases ADD COLUMN ${col}`) } catch {}
  }

  // 6. Migrate existing 1-to-1 messages into conversations
  const existingMsgCount = db.prepare("SELECT COUNT(*) as c FROM messages WHERE conversation_id IS NULL").get().c
  if (existingMsgCount > 0) {
    console.log(`[IM Migration] Converting ${existingMsgCount} legacy messages to conversations...`)

    // For each unique (sender, receiver) pair, create a conversation
    const pairs = db.prepare(`
      SELECT DISTINCT
        CASE WHEN sender_id < receiver_id THEN sender_id ELSE receiver_id END as a,
        CASE WHEN sender_id < receiver_id THEN receiver_id ELSE sender_id END as b
      FROM messages
      WHERE conversation_id IS NULL
    `).all()

    const insertConv = db.prepare('INSERT INTO conversations (type, created_by_id) VALUES (?, ?)')
    const insertMember = db.prepare('INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role) VALUES (?, ?, ?)')
    const updateMsg = db.prepare('UPDATE messages SET conversation_id = ? WHERE conversation_id IS NULL AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))')
    const updateLastMsg = db.prepare('UPDATE conversations SET last_message_id = (SELECT MAX(id) FROM messages WHERE conversation_id = ?), last_message_at = (SELECT MAX(created_at) FROM messages WHERE conversation_id = ?), updated_at = (SELECT MAX(created_at) FROM messages WHERE conversation_id = ?) WHERE id = ?')

    for (const pair of pairs) {
      const conv = insertConv.run('direct', pair.a)
      const convId = conv.lastInsertRowid
      insertMember.run(convId, pair.a, 'owner')
      insertMember.run(convId, pair.b, 'owner')
      updateMsg.run(convId, pair.a, pair.b, pair.b, pair.a)
      updateLastMsg.run(convId, convId, convId, convId)
    }
    console.log(`[IM Migration] Created ${pairs.length} conversations`)

    // Copy content → body for existing messages
    db.prepare("UPDATE messages SET body = content WHERE body = '' AND content != ''").run()
    db.prepare("UPDATE messages SET type = CASE WHEN media_type = 'image' THEN 'image' WHEN media_type = 'video' THEN 'video' ELSE 'text' END WHERE type = 'text'").run()
    console.log('[IM Migration] Migrated message content → body')
  }
})()

// Fix: Initialize last_read_message_id for members where it's 0
;(function fixLastReadMessageId() {
  const result = db.prepare(`
    UPDATE conversation_members SET last_read_message_id = (
      SELECT COALESCE(MAX(m.id), 0) FROM messages m 
      WHERE m.conversation_id = conversation_members.conversation_id
    )
    WHERE last_read_message_id IS NULL OR last_read_message_id = 0
  `).run()
  if (result.changes > 0) console.log(`[IM Migration] Fixed last_read_message_id for ${result.changes} members`)
})()

// Ensure uploads directory exists
const fs = require('fs')
const uploadsDir = path.join(__dirname, 'uploads')
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true })

// ── Schema migrations (add missing columns without data loss) ──
try { db.exec("ALTER TABLE users ADD COLUMN user_type TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN real_name TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN id_card_hash TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN id_card_last4 TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN verified_at TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN verification_method TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE posts ADD COLUMN share_cost INTEGER DEFAULT 0") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN invited_by INTEGER REFERENCES users(id)") } catch {}
try { db.exec("ALTER TABLE posts ADD COLUMN is_deleted INTEGER DEFAULT 0") } catch {}
try { db.exec("ALTER TABLE posts ADD COLUMN deleted_at TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE posts ADD COLUMN post_type TEXT DEFAULT 'post'") } catch {}
try { db.exec("ALTER TABLE posts ADD COLUMN article_title TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE posts ADD COLUMN article_html TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE post_replies ADD COLUMN is_deleted INTEGER DEFAULT 0") } catch {}
try { db.exec("ALTER TABLE post_replies ADD COLUMN parent_reply_id INTEGER REFERENCES post_replies(id)") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN phone_verified_at TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE notifications ADD COLUMN dedupe_key TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE messages ADD COLUMN media_url TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE messages ADD COLUMN media_type TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE messages ADD COLUMN media_poster_url TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN aiCredits INTEGER DEFAULT 3") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN aiPlan TEXT DEFAULT 'free'") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN aiUsageToday INTEGER DEFAULT 0") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN aiUsageDate TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN aiCreditsResetMonth TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE ai_call_logs ADD COLUMN provider TEXT DEFAULT ''") } catch {}
try { db.exec("ALTER TABLE ai_call_logs ADD COLUMN template_id TEXT DEFAULT ''") } catch {}

// ☆ 实名认证：身份证正反面照片路径
try { db.exec("ALTER TABLE users ADD COLUMN id_card_front TEXT DEFAULT NULL") } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN id_card_back TEXT DEFAULT NULL") } catch {}

// ☆ 合规：回填已有手机号但未标记验证的老用户（注册时已有手机号视为已验证）
const backfilled = db.prepare(
  "UPDATE users SET phone_verified_at = datetime('now','localtime') WHERE phone IS NOT NULL AND phone != '' AND phone_verified_at IS NULL"
).run()
if (backfilled.changes > 0) console.log(`[DB] 回填 ${backfilled.changes} 个老用户的手机验证状态`)

// ── Performance indexes (P0 fix — 2026-05-21 audit) ──
try { db.exec('CREATE INDEX IF NOT EXISTS idx_posts_is_deleted ON posts(is_deleted)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_post_retweets_user ON post_retweets(user_id)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_post_retweets_post ON post_retweets(post_id)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC)') } catch {}
try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_post_replies_is_deleted ON post_replies(is_deleted)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_post_replies_parent ON post_replies(parent_reply_id)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_coin_transactions_user ON coin_transactions(user_id)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_job_applications_applicant ON job_applications(applicant_id)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_video_projects_created_by ON video_projects(created_by)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_recharge_orders_user ON recharge_orders(user_id)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id)') } catch {}

// ☆ 合规：软删除触发器（is_deleted 列已存在后创建）
try { db.exec("DROP TRIGGER IF EXISTS posts_fts_soft_delete") } catch {}
db.exec(`
  CREATE TRIGGER IF NOT EXISTS posts_fts_soft_delete AFTER UPDATE OF is_deleted ON posts BEGIN
    INSERT INTO posts_fts(posts_fts, rowid, content, user_name, user_handle)
    SELECT 'delete', new.id, '', '', '' WHERE new.is_deleted = 1;
  END;
`)
// Remove already-deleted posts from FTS index (idempotent)
db.exec(`
  INSERT INTO posts_fts(posts_fts, rowid, content, user_name, user_handle)
  SELECT 'delete', id, '', '', '' FROM posts WHERE is_deleted = 1
`)
console.log('[DB] 软删除触发器已就绪')

// ── Seed default admin if no users exist (development only) ──
const bcrypt = require('bcryptjs')
const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count
if (userCount === 0 && process.env.NODE_ENV !== 'production') {
  const adminPwd = process.env.ADMIN_PASSWORD || 'admin123'
  const hash = bcrypt.hashSync(adminPwd, 10)
  db.prepare(`INSERT INTO users (username, password_hash, display_name, role, province, city)
    VALUES (?, ?, ?, ?, ?, ?)`).run('admin', hash, '系统管理员', 'admin', '', '')
  
  // Seed some test users
  db.prepare(`INSERT INTO users (username, password_hash, display_name, role, province, city)
    VALUES (?, ?, ?, ?, ?, ?)`).run('provincial1', bcrypt.hashSync('123456', 10), '省级推广员张三', 'provincial', '广东省', '广州')
  db.prepare(`INSERT INTO users (username, password_hash, display_name, role, province, city)
    VALUES (?, ?, ?, ?, ?, ?)`).run('city1', bcrypt.hashSync('123456', 10), '市级推广员李四', 'city', '广东省', '深圳')
  db.prepare(`INSERT INTO users (username, password_hash, display_name, role, province, city)
    VALUES (?, ?, ?, ?, ?, ?)`).run('user1', bcrypt.hashSync('123456', 10), '普通用户王五', 'user', '广东省', '广州')
  
  // Seed sample jobs
  db.prepare(`INSERT INTO jobs (title, company, location, salary, type, description, requirements, poster_id, poster_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'React 前端工程师', '某科技公司', '深圳', '15K-25K', '全职',
    '负责公司核心产品的前端开发，使用 React + TypeScript 技术栈。参与产品需求讨论和架构设计。',
    '1. 3年以上前端开发经验\n2. 精通 React、TypeScript\n3. 熟悉前端工程化\n4. 良好的沟通能力',
    1, '系统管理员'
  )
  db.prepare(`INSERT INTO jobs (title, company, location, salary, type, description, requirements, poster_id, poster_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    '全栈开发工程师', '某创业公司', '广州', '20K-35K', '全职',
    '全栈开发，负责从数据库到前端界面的完整实现。技术栈：Node.js + React + PostgreSQL。',
    '1. 5年以上开发经验\n2. 熟悉 Node.js 和 React\n3. 有数据库设计经验\n4. 远程办公友好',
    1, '系统管理员'
  )
  db.prepare(`INSERT INTO jobs (title, company, location, salary, type, description, requirements, poster_id, poster_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'UI/UX 设计师（实习）', '某设计工作室', '广州', '3K-5K', '实习',
    '协助主设计师完成产品界面设计，参与用户调研和原型设计。',
    '1. 设计相关专业在读\n2. 熟练使用 Figma\n3. 有作品集优先',
    1, '系统管理员'
  )
}

// Seed coin shop items (independent of user seed)
const shopCount = db.prepare('SELECT COUNT(*) as c FROM coin_shop_items').get().c
if (shopCount === 0) {
  db.prepare("INSERT INTO coin_shop_items (name, description, price, category, sort_order) VALUES (?, ?, ?, ?, ?)")
    .run('AI视频生成 x1', '一次AI视频制作机会', 20, 'video', 1)
  db.prepare("INSERT INTO coin_shop_items (name, description, price, category, sort_order) VALUES (?, ?, ?, ?, ?)")
    .run('AI视频生成 x5', '五次AI视频制作机会，省20币', 80, 'video', 2)
  db.prepare("INSERT INTO coin_shop_items (name, description, price, category, sort_order) VALUES (?, ?, ?, ?, ?)")
    .run('热门推荐位 x1天', '让你的帖子在首页推荐位展示24小时', 30, 'promotion', 3)
  db.prepare("INSERT INTO coin_shop_items (name, description, price, category, sort_order) VALUES (?, ?, ?, ?, ?)")
    .run('个人主页装饰 - 金框', '你的个人主页头像添加金色边框', 50, 'cosmetic', 4)
  db.prepare("INSERT INTO coin_shop_items (name, description, price, category, sort_order) VALUES (?, ?, ?, ?, ?)")
    .run('私信高级表情包', '解锁20个高级聊天表情包', 15, 'chat', 5)
}

// ── Materials Table ──
db.exec(`
  CREATE TABLE IF NOT EXISTS materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL DEFAULT 'file' CHECK(type IN ('screenshot','stl','ai_communication','video','case_note','file')),
    source TEXT DEFAULT '',
    source_id TEXT DEFAULT '',
    title TEXT DEFAULT '',
    description TEXT DEFAULT '',
    thumbnail_url TEXT DEFAULT '',
    file_url TEXT DEFAULT '',
    file_type TEXT DEFAULT '',
    file_size INTEGER DEFAULT 0,
    is_deidentified INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )
`)
try { db.exec('CREATE INDEX IF NOT EXISTS idx_materials_user ON materials(user_id, created_at DESC)') } catch {}

// ── Blacklist Table ──
db.exec(`
  CREATE TABLE IF NOT EXISTS blacklist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    blocked_user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(user_id, blocked_user_id)
  )
`)
try { db.exec('CREATE INDEX IF NOT EXISTS idx_blacklist_user ON blacklist(user_id)') } catch {}

// ── AI Tasks Table ──
db.exec(`
  CREATE TABLE IF NOT EXISTS ai_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    workflow TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','success','failed','cancelled')),
    input TEXT DEFAULT '{}',
    output TEXT DEFAULT NULL,
    error TEXT DEFAULT NULL,
    progress INTEGER DEFAULT 0,
    started_at TEXT DEFAULT NULL,
    completed_at TEXT DEFAULT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )
`)
try { db.exec('CREATE INDEX IF NOT EXISTS idx_ai_tasks_user ON ai_tasks(user_id, created_at DESC)') } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON ai_tasks(status)') } catch {}

// ── Medical Record Tables ──
db.exec(`
  CREATE TABLE IF NOT EXISTS medical_record_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    sections TEXT NOT NULL DEFAULT '[]',
    prompt_template TEXT DEFAULT '',
    sort_order INTEGER DEFAULT 0,
    is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )
`)
db.exec(`
  CREATE TABLE IF NOT EXISTS medical_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    template_id INTEGER REFERENCES medical_record_templates(id),
    patient_name TEXT DEFAULT '',
    patient_id TEXT DEFAULT '',
    title TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','completed','archived')),
    content TEXT NOT NULL DEFAULT '{}',
    ai_generated INTEGER DEFAULT 0,
    task_id INTEGER REFERENCES ai_tasks(id),
    source TEXT DEFAULT '',
    source_id TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )
`)
try { db.exec('CREATE INDEX IF NOT EXISTS idx_medical_records_user ON medical_records(user_id, created_at DESC)') } catch {}

// Seed default medical record templates
const templateCount = db.prepare('SELECT COUNT(*) as c FROM medical_record_templates').get().c
if (templateCount === 0) {
  const insertTemplate = db.prepare('INSERT INTO medical_record_templates (name, description, sections, sort_order) VALUES (?, ?, ?, ?)')
  const templates = [
    ['种植初诊', '种植牙初次就诊评估记录', '["主诉","现病史","既往史","口腔检查","影像学所见","初步诊断","治疗建议","医嘱","复诊建议"]', 1],
    ['种植术前评估', '种植手术前全面评估', '["主诉","全身健康状况","口腔检查","影像学分析","骨量评估","手术方案","风险提示","术前准备","复诊建议"]', 2],
    ['种植术后复查', '种植手术后定期复查', '["主诉","术后时间","口腔检查","影像学所见","种植体状态","软组织情况","咬合检查","处理意见","复诊建议"]', 3],
    ['拔牙记录', '拔牙手术记录', '["主诉","拔牙指征","术前检查","麻醉方式","手术过程","术后医嘱","复诊建议"]', 4],
    ['修复初诊', '修复科初次就诊记录', '["主诉","现病史","口腔检查","修复方案","治疗计划","医嘱","复诊建议"]', 5],
    ['正畸初诊', '正畸科初次就诊记录', '["主诉","面型检查","口内检查","影像学分析","诊断","矫治方案","治疗计划","复诊建议"]', 6],
    ['牙周病初诊', '牙周科初次就诊记录', '["主诉","现病史","全身状况","口腔卫生习惯","牙周检查","影像学所见","诊断","治疗计划","医嘱"]', 7],
    ['知情沟通记录', '医患沟通及知情同意记录', '["沟通内容","患者问题","医生解答","治疗方案说明","风险告知","患者确认","医生备注"]', 8],
    ['复诊病程记录', '复诊病程进展记录', '["主诉","本次就诊原因","口腔检查","处理措施","治疗效果","医嘱","复诊建议"]', 9],
  ]
  for (const t of templates) insertTemplate.run(...t)
}

// ── Medical Records Enhancement: Add new columns (idempotent) ──
const mrNewCols = [
  'case_id INTEGER DEFAULT NULL',
  'patient_alias TEXT DEFAULT \'\'',
  'template_type TEXT DEFAULT \'\'',
  'source_input_json TEXT DEFAULT \'{"chiefComplaint":"","doctorInput":"","examInput":"","imageNotes":"","assetIds":[],"dicomSnapshotIds":[]}\'',
  'doctor_reviewed INTEGER DEFAULT 0',
  'reviewed_at TEXT DEFAULT NULL',
  'exported_at TEXT DEFAULT NULL',
  'version INTEGER DEFAULT 1',
  'ai_task_id INTEGER DEFAULT NULL',
  'record_status TEXT DEFAULT \'draft\' CHECK(record_status IN (\'draft\',\'confirmed\',\'synced\'))',
]
for (const col of mrNewCols) {
  try { db.exec(`ALTER TABLE medical_records ADD COLUMN ${col}`) } catch {}
}

// ── Speech Transcripts Table ──
db.exec(`
  CREATE TABLE IF NOT EXISTS speech_transcripts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    case_id INTEGER DEFAULT NULL,
    audio_url TEXT DEFAULT '',
    transcript_text TEXT DEFAULT '',
    segments_json TEXT DEFAULT '[]',
    provider TEXT DEFAULT '',
    duration_seconds INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )
`)
try { db.exec('CREATE INDEX IF NOT EXISTS idx_speech_transcripts_user ON speech_transcripts(user_id, created_at DESC)') } catch {}

module.exports = db
