CREATE TABLE doc_image (
  doc_id bigint NOT NULL,
  asset_id char(32) NOT NULL,
  extension varchar(8) NOT NULL,
  PRIMARY KEY (doc_id,asset_id),
  KEY idx_doc_image_asset (asset_id)
);

CREATE TABLE IF NOT EXISTS doc_legacy_image (
  doc_id bigint NOT NULL,
  source_hash char(64) NOT NULL,
  PRIMARY KEY (doc_id,source_hash)
);

ALTER TABLE attachment ADD COLUMN removed bit(1) NOT NULL DEFAULT b'0';

CREATE TABLE doc_user_state (
  user_id bigint NOT NULL,
  doc_id bigint NOT NULL,
  favorite bit(1) NOT NULL DEFAULT b'0',
  visited_at datetime(6),
  PRIMARY KEY (user_id,doc_id),
  KEY idx_doc_state_visit (user_id,visited_at)
);

CREATE TABLE doc_template (
  doc_id bigint NOT NULL PRIMARY KEY,
  created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
);

CREATE TABLE doc_notification (
  id bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id bigint NOT NULL,
  actor_id bigint NOT NULL,
  doc_id bigint NOT NULL,
  thread_id varchar(64) NOT NULL,
  created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  read_at datetime(6),
  KEY idx_doc_notification_user (user_id,id),
  UNIQUE KEY uq_doc_notice_thread (user_id,doc_id,thread_id)
);
