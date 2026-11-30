CREATE TABLE "AdminUser" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "username" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "secret_fingerprint" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_AdminUser_username" UNIQUE ("username")
);

CREATE TABLE "AsyncTask" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "task_id" TEXT NOT NULL,
  "task_type" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "params_json" TEXT NOT NULL,
  "result_json" TEXT,
  "log_text" TEXT NOT NULL,
  "error_message" TEXT,
  "binary_id" TEXT,
  "started_at" TEXT,
  "finished_at" TEXT,
  "created_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_AsyncTask_task_id" UNIQUE ("task_id")
);

CREATE TABLE "AuditLog" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "action" TEXT NOT NULL,
  "target" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "detail_json" TEXT,
  "actor" TEXT NOT NULL,
  "ip_address" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE "CaddyBinary" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "binary_id" TEXT NOT NULL,
  "caddy_version" TEXT NOT NULL,
  "requested_version" TEXT NOT NULL,
  "plugins_json" TEXT NOT NULL,
  "modules_json" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "storage_path" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "is_active" INTEGER NOT NULL DEFAULT false,
  "last_validated_rev" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_CaddyBinary_binary_id" UNIQUE ("binary_id")
);

CREATE TABLE "DraftFile" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "path" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "disabled" INTEGER NOT NULL DEFAULT false,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_DraftFile_path" UNIQUE ("path")
);

CREATE TABLE "DraftState" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "key" TEXT NOT NULL,
  "base_revision" INTEGER NOT NULL,
  "draft_version" INTEGER NOT NULL,
  "updated_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_DraftState_key" UNIQUE ("key")
);

CREATE TABLE "RegistryCache" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "cache_key" TEXT NOT NULL,
  "payload_json" TEXT NOT NULL,
  "package_count" INTEGER NOT NULL,
  "etag" TEXT,
  "fetched_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_RegistryCache_cache_key" UNIQUE ("cache_key")
);

CREATE TABLE "Revision" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "revision_number" INTEGER NOT NULL,
  "source" TEXT NOT NULL,
  "comment" TEXT NOT NULL,
  "files_json" TEXT NOT NULL,
  "adapted_json" TEXT NOT NULL,
  "caddy_version" TEXT NOT NULL,
  "binary_sha256" TEXT NOT NULL,
  "restarted" INTEGER NOT NULL DEFAULT false,
  "is_active" INTEGER NOT NULL DEFAULT false,
  "rollback_from" INTEGER,
  "created_by" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_Revision_revision_number" UNIQUE ("revision_number")
);

CREATE TABLE "Session" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "token_hash" TEXT NOT NULL,
  "csrf_token" TEXT NOT NULL,
  "ip_address" TEXT NOT NULL,
  "user_agent" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT "uq_Session_token_hash" UNIQUE ("token_hash")
);
