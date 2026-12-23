CREATE TABLE ai_generations (
  id             CHAR(36)      NOT NULL PRIMARY KEY,
  venue_id       CHAR(36)      NOT NULL,
  kind           ENUM('description', 'translation', 'caption', 'prep_note') NOT NULL,
  product_id     VARCHAR(36)   NOT NULL,
  product_name   VARCHAR(80)   NOT NULL,
  locale         ENUM('es', 'gl', 'en', 'pt') NOT NULL,
  source_text    VARCHAR(500)  NULL,
  text           VARCHAR(500)  NOT NULL,
  prompt_version VARCHAR(20)   NOT NULL,
  model          VARCHAR(100)  NOT NULL,
  tokens         INT UNSIGNED  NOT NULL,
  status         ENUM('draft', 'accepted') NOT NULL DEFAULT 'draft',
  created_by     VARCHAR(36)   NOT NULL,
  created_at     DATETIME(3)   NOT NULL,
  accepted_by    VARCHAR(36)   NULL,
  accepted_at    DATETIME(3)   NULL,
  KEY idx_ai_generations_day (venue_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
