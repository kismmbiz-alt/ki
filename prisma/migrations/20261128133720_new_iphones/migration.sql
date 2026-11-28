-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "iphoneConfig" JSONB;

-- CreateTable
CREATE TABLE "IphoneSupplier" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL DEFAULT '',
    "postIds" INTEGER[],
    "extraCost" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastUpdatedAt" TIMESTAMP(3),
    "lastFound" INTEGER NOT NULL DEFAULT 0,
    "lastSkipped" TEXT NOT NULL DEFAULT '',
    "lastHash" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IphoneSupplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IphonePrice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "memory" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "region" TEXT NOT NULL DEFAULT '',
    "cost" INTEGER NOT NULL,
    "sortKey" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IphonePrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TgAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "apiId" INTEGER NOT NULL,
    "apiHash" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "session" TEXT NOT NULL DEFAULT '',
    "codeHash" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "userName" TEXT NOT NULL DEFAULT '',
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TgAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IphoneSupplier_companyId_idx" ON "IphoneSupplier"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "IphoneSupplier_companyId_id_key" ON "IphoneSupplier"("companyId", "id");

-- CreateIndex
CREATE INDEX "IphonePrice_companyId_supplierId_idx" ON "IphonePrice"("companyId", "supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "IphonePrice_companyId_id_key" ON "IphonePrice"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "TgAccount_companyId_key" ON "TgAccount"("companyId");

-- AddForeignKey
ALTER TABLE "IphoneSupplier" ADD CONSTRAINT "IphoneSupplier_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IphonePrice" ADD CONSTRAINT "IphonePrice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IphonePrice" ADD CONSTRAINT "IphonePrice_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "IphoneSupplier"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TgAccount" ADD CONSTRAINT "TgAccount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Право «Новые iPhone» для уже созданных должностей: кто продаёт — видит цены для клиента.
-- Поставщиков и закупку по умолчанию видит только владелец (право iphonesAdmin выдаётся вручную).
UPDATE "Position" SET "perms" = array_append("perms", 'iphones') WHERE 'sales' = ANY("perms") AND NOT ('iphones' = ANY("perms"));
