CREATE TABLE weather_snapshots (
  venue_id         CHAR(36)    NOT NULL,
  day              DATE        NOT NULL,
  rain_probability TINYINT     NOT NULL,
  temp_min_c       TINYINT     NOT NULL,
  temp_max_c       TINYINT     NOT NULL,
  fetched_at       DATETIME(3) NOT NULL,
  PRIMARY KEY (venue_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fixture_feeds (
  venue_id CHAR(36)    NOT NULL,
  team     VARCHAR(60) NOT NULL,
  PRIMARY KEY (venue_id, team)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE demand_forecasts (
  venue_id   CHAR(36)    NOT NULL,
  day        DATE        NOT NULL,
  weather    JSON        NULL,
  matches    JSON        NOT NULL,
  items      JSON        NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (venue_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
