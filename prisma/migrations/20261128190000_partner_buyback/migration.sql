-- Приглашённые перекупы: отдельная роль, приёмка выкупа в магазин, выплаты бонусов.
ALTER TYPE "Role" ADD VALUE 'PARTNER';

ALTER TABLE "Listing" ADD COLUMN "acceptedAt" TIMESTAMP(3);
ALTER TABLE "Listing" ADD COLUMN "acceptedById" TEXT;
-- все прежние выкупы делали сотрудники магазина: техника уже на складе
UPDATE "Listing" SET "acceptedAt" = "boughtAt" WHERE "status" = 'BOUGHT';

CREATE TABLE "BuybackPayout" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "cashTxId" TEXT,
    "comment" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BuybackPayout_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BuybackPayout_companyId_userId_idx" ON "BuybackPayout"("companyId", "userId");
ALTER TABLE "BuybackPayout" ADD CONSTRAINT "BuybackPayout_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BuybackPayout" ADD CONSTRAINT "BuybackPayout_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "User"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
