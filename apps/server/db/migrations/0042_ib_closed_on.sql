ALTER TABLE `ib_runs` ADD `closed_on` date;
--> statement-breakpoint
UPDATE ib_runs i
JOIN strategy_runs s ON s.id = i.run_id AND s.status = 'closed'
JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = i.run_id
LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = i.run_id
LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = i.run_id
SET i.closed_on = GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start))
WHERE i.closed_on IS NULL;
