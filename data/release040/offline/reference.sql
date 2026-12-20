WITH RECURSIVE rooted(id, depth) AS (
  SELECT e.id, 0
  FROM employees AS e
  LEFT JOIN employees AS p ON p.id = e.manager_id
  WHERE p.id IS NULL
  UNION ALL
  SELECT c.id, r.depth + 1
  FROM rooted AS r
  JOIN employees AS c ON c.manager_id = r.id
  WHERE r.depth < 50
)
SELECT e.id, e.manager_id, r.depth AS depth
FROM employees AS e LEFT JOIN rooted AS r ON r.id = e.id
ORDER BY e.id;
