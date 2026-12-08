-- Retention runs on every integration request: prune by index, never scan household history.
CREATE INDEX idx_integration_activity_time ON integration_activity(timestamp);
CREATE INDEX idx_integration_rate_minute ON integration_rate_limits(minute);
