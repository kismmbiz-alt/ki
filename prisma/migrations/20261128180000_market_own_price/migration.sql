-- CreateTable
CREATE TABLE "MarketOwnPrice" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "memoryGb" INTEGER NOT NULL,
    "condition" TEXT NOT NULL DEFAULT '',
    "buyPrice" INTEGER,
    "marketPrice" INTEGER,
    "note" TEXT NOT NULL DEFAULT '',
    "sortKey" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "MarketOwnPrice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketOwnPrice_companyId_model_memoryGb_idx" ON "MarketOwnPrice"("companyId", "model", "memoryGb");

-- CreateIndex
CREATE UNIQUE INDEX "MarketOwnPrice_companyId_id_key" ON "MarketOwnPrice"("companyId", "id");

-- AddForeignKey
ALTER TABLE "MarketOwnPrice" ADD CONSTRAINT "MarketOwnPrice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
