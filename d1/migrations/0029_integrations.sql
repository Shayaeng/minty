-- Additive only: integration permissions are independent of household financial records.
CREATE TABLE integrations (
 id TEXT PRIMARY KEY, name TEXT NOT NULL,
 auth_type TEXT NOT NULL CHECK(auth_type IN ('service','oauth')),
 service_client_id TEXT UNIQUE,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)),
 purposes TEXT NOT NULL CHECK(json_valid(purposes)),
 all_accounts INTEGER NOT NULL DEFAULT 0 CHECK(all_accounts IN(0,1)),
 account_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(account_ids)),
 scopes TEXT NOT NULL CHECK(json_valid(scopes)),
 expires_at TEXT, version INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 updated_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 CHECK((auth_type='service' AND service_client_id IS NOT NULL) OR (auth_type='oauth' AND service_client_id IS NULL))
);
CREATE TABLE integration_activity (
 id INTEGER PRIMARY KEY AUTOINCREMENT, integration_id TEXT,
 timestamp TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 operation TEXT NOT NULL, purpose TEXT, account_ids TEXT NOT NULL DEFAULT '[]',
 status TEXT NOT NULL CHECK(status IN('success','denied','error','rate_limited'))
);
CREATE INDEX idx_integration_activity_identity ON integration_activity(integration_id,id DESC);
CREATE TABLE integration_rate_limits (
 integration_id TEXT NOT NULL, minute INTEGER NOT NULL, n INTEGER NOT NULL,
 PRIMARY KEY(integration_id,minute)
) WITHOUT ROWID;
