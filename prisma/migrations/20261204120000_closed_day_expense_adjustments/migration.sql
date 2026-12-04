CREATE UNIQUE INDEX "DailyClose_tenant_id_key" ON "DailyClose"("tenantId", "id");

ALTER TABLE "Expense"
    ADD COLUMN "adjustedDailyCloseId" TEXT,
    ADD COLUMN "closeAdjustmentReason" TEXT,
    ADD COLUMN "closeAdjustmentActorId" TEXT,
    ADD CONSTRAINT "Expense_closed_day_adjustment_fields_check" CHECK (
        ("adjustedDailyCloseId" IS NULL AND "closeAdjustmentReason" IS NULL AND "closeAdjustmentActorId" IS NULL)
        OR (
            "tenantId" IS NOT NULL AND "adjustedDailyCloseId" IS NOT NULL
            AND "closeAdjustmentReason" IS NOT NULL AND length(btrim("closeAdjustmentReason")) > 0
            AND "closeAdjustmentActorId" IS NOT NULL AND length(btrim("closeAdjustmentActorId")) > 0
        )
    ),
    ADD CONSTRAINT "Expense_tenantId_adjustedDailyCloseId_fkey" FOREIGN KEY ("tenantId", "adjustedDailyCloseId")
        REFERENCES "DailyClose"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Expense_tenantId_adjustedDailyCloseId_idx" ON "Expense"("tenantId", "adjustedDailyCloseId");
