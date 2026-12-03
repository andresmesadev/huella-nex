ALTER TABLE "Expense"
    ADD COLUMN "deletedFixedExpenseId" TEXT,
    DROP CONSTRAINT "Expense_fixed_expense_reference_check",
    ADD CONSTRAINT "Expense_fixed_expense_reference_check" CHECK (
        ("fixedExpenseId" IS NULL AND "deletedFixedExpenseId" IS NULL AND "fixedExpenseDueOn" IS NULL)
        OR ("tenantId" IS NOT NULL AND "fixedExpenseDueOn" IS NOT NULL
            AND (("fixedExpenseId" IS NOT NULL) <> ("deletedFixedExpenseId" IS NOT NULL)))
    );

CREATE INDEX "Expense_tenantId_fixedExpenseDueOn_idx" ON "Expense"("tenantId", "fixedExpenseDueOn");
