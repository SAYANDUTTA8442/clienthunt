-- Same statement as src/lib/ratelimit.ts, hammered on one key: no hit may be lost.
INSERT INTO rate_limits(key, window_start, hits)
VALUES ('lt:hot', to_timestamp(floor(extract(epoch FROM now()) / 3600.0::float8) * 3600.0::float8), 1)
ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limits.hits + 1 RETURNING hits;
