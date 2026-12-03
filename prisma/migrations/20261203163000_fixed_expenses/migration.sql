CREATE TABLE "FixedExpense" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "staffId" TEXT,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL CHECK ("amount" > 0),
    "frequency" TEXT NOT NULL,
    "firstDay" INTEGER NOT NULL,
    "secondDay" INTEGER,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FixedExpense_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FixedExpense_schedule_check" CHECK (
        ("frequency" = 'monthly' AND "firstDay" BETWEEN 1 AND 31 AND "secondDay" IS NULL)
        OR ("frequency" = 'semimonthly' AND "firstDay" BETWEEN 1 AND 15
            AND "secondDay" IS NOT NULL AND "secondDay" BETWEEN 16 AND 31)
    ),
    CONSTRAINT "FixedExpense_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FixedExpense_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "FixedExpense_tenant_id_key" ON "FixedExpense"("tenantId", "id");

ALTER TABLE "Expense"
    ADD COLUMN "fixedExpenseId" TEXT,
    ADD COLUMN "fixedExpenseDueOn" DATE,
    ADD CONSTRAINT "Expense_fixed_expense_reference_check" CHECK (
        ("fixedExpenseId" IS NULL AND "fixedExpenseDueOn" IS NULL)
        OR ("tenantId" IS NOT NULL AND "fixedExpenseId" IS NOT NULL AND "fixedExpenseDueOn" IS NOT NULL)
    ),
    ADD CONSTRAINT "Expense_tenantId_fixedExpenseId_fkey" FOREIGN KEY ("tenantId", "fixedExpenseId")
        REFERENCES "FixedExpense"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Expense_fixedExpenseId_fixedExpenseDueOn_idx" ON "Expense"("fixedExpenseId", "fixedExpenseDueOn");
CREATE UNIQUE INDEX "Expense_one_active_fixed_payment"
    ON "Expense"("fixedExpenseId", "fixedExpenseDueOn")
    WHERE "fixedExpenseId" IS NOT NULL AND "status" = 'active';
