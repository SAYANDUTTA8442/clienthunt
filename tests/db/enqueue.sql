-- 100 clients all try to queue the same mail for the same team: the unique index must keep exactly one.
INSERT INTO mail_jobs(team_id, type) SELECT id, 'QR' FROM teams WHERE code = 'LT-DEDUPE' ON CONFLICT DO NOTHING;
