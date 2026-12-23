DELETE FROM ai_generations WHERE status = 'rejected';

ALTER TABLE ai_generations
  DROP COLUMN reject_reason,
  DROP COLUMN decided_by_name,
  DROP COLUMN tone,
  MODIFY COLUMN status ENUM('draft', 'accepted') NOT NULL DEFAULT 'draft',
  RENAME COLUMN decided_by TO accepted_by,
  RENAME COLUMN decided_at TO accepted_at;

ALTER TABLE demand_forecasts DROP COLUMN week;

DROP TABLE fixture_settings;
