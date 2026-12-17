-- Initial Abode API schema

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone_number TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  haptics_enabled INTEGER NOT NULL DEFAULT 1,
  sounds_enabled INTEGER NOT NULL DEFAULT 1,
  name TEXT,
  avatar_url TEXT,
  birthday TEXT,
  achievement_score INTEGER DEFAULT 0,
  activity_score INTEGER DEFAULT 0,
  invited INTEGER DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  access_token TEXT PRIMARY KEY,
  refresh_token TEXT UNIQUE NOT NULL,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  invalidates_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS abodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  theme TEXT NOT NULL,
  invite_code TEXT,
  icon TEXT,
  widget_count INTEGER NOT NULL DEFAULT 0,
  timezone TEXT DEFAULT 'UTC',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  description TEXT,
  score INTEGER DEFAULT 0,
  created_by INTEGER,
  activity_count INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS abode_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  abode_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  number_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  nickname TEXT,
  score INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(abode_id, user_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  uuid TEXT PRIMARY KEY,
  abode_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  blurhash TEXT,
  thumbnail TEXT,
  attachment TEXT,
  mentioned_user_ids TEXT NOT NULL DEFAULT '[]',
  icon_id TEXT,
  widget_id INTEGER,
  activity_type TEXT,
  reactions TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_abode_created
  ON chat_messages (abode_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_settings (
  user_id INTEGER PRIMARY KEY,
  level TEXT NOT NULL DEFAULT 'all',
  chat TEXT NOT NULL DEFAULT 'all',
  morning_summary_enabled INTEGER NOT NULL DEFAULT 1,
  activity_enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS widgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  template_id TEXT NOT NULL,
  abode_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  can_be_resized INTEGER NOT NULL DEFAULT 1,
  can_be_renamed INTEGER NOT NULL DEFAULT 1,
  can_be_themed INTEGER NOT NULL DEFAULT 1,
  single_action_per_user INTEGER DEFAULT 0,
  is_unique INTEGER NOT NULL DEFAULT 0,
  spans_both_columns INTEGER NOT NULL DEFAULT 0,
  theme INTEGER
);

CREATE TABLE IF NOT EXISTS widget_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL DEFAULT 'content',
  widget_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  data TEXT,
  sort_key INTEGER DEFAULT 0,
  updated_at TEXT NOT NULL,
  associated_content_uuid TEXT
);

CREATE INDEX IF NOT EXISTS idx_widget_data_widget
  ON widget_data (widget_id, sort_key ASC, id ASC);

CREATE TABLE IF NOT EXISTS widget_layout (
  abode_id INTEGER NOT NULL,
  widget_id INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  column_name TEXT NOT NULL,
  PRIMARY KEY (abode_id, widget_id)
);
