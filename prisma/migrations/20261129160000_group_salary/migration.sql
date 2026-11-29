-- Зарплата по группе товаров и по товару (как в LiveSklad).
ALTER TABLE "ProductGroup" ADD COLUMN "salaryPercent" INTEGER, ADD COLUMN "salaryFixed" INTEGER;
ALTER TABLE "Product" ADD COLUMN "salaryPercent" INTEGER, ADD COLUMN "salaryFixed" INTEGER;
