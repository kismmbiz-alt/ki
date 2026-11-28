-- Должность «Приглашённый перекуп» в каждой компании (только «Рынок»: оценка, поиск, свои выкупы).
INSERT INTO "Position" ("id", "companyId", "name", "baseRole", "perms", "sort", "createdAt")
SELECT 'pp' || substr(md5(random()::text || c."id"), 1, 23), c."id", 'Приглашённый перекуп', 'PARTNER', ARRAY['buyback']::TEXT[], 90, CURRENT_TIMESTAMP
FROM "Company" c
WHERE NOT EXISTS (SELECT 1 FROM "Position" p WHERE p."companyId" = c."id" AND p."baseRole" = 'PARTNER');
