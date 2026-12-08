-- Dates are explicit human-maintained inventory review metadata, not valuations.
-- NULL preserves unknown review dates on every existing account.
ALTER TABLE account_lifecycle ADD COLUMN inventory_last_checked_date TEXT;
ALTER TABLE account_lifecycle ADD COLUMN inventory_next_review_date TEXT;
