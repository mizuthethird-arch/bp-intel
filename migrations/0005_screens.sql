CREATE TABLE fixture_settings (
  venue_id     CHAR(36)    NOT NULL PRIMARY KEY,
  competition  VARCHAR(40) NULL,
  draft_events BOOLEAN     NOT NULL DEFAULT TRUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE demand_forecasts ADD COLUMN week JSON NULL;

ALTER TABLE ai_generations
  RENAME COLUMN accepted_by TO decided_by,
  RENAME COLUMN accepted_at TO decided_at,
  MODIFY COLUMN status ENUM('draft', 'accepted', 'rejected') NOT NULL DEFAULT 'draft',
  ADD COLUMN tone ENUM('friendly', 'formal') NOT NULL DEFAULT 'friendly',
  ADD COLUMN decided_by_name VARCHAR(120) NULL,
  ADD COLUMN reject_reason VARCHAR(200) NULL;
