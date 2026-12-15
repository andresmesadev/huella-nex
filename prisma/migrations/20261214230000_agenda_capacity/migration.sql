BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "Tenant" ADD COLUMN "agendaCapacity" JSONB;
ALTER TABLE "Appointment" ADD COLUMN "capacityMinutes" INTEGER,
  ADD CONSTRAINT "appointment_capacity_valid" CHECK (
    "capacityMinutes" IS NULL OR (
      "capacityMinutes" BETWEEN 1 AND 1440 AND "tenantId" IS NOT NULL
      AND "availabilityBucket" IS NOT NULL AND "staffId" IS NOT NULL
    )
  );
-- Keep the original guarantee for every legacy booking. Build before swapping.
CREATE UNIQUE INDEX "appointment_legacy_slot_unique"
  ON "Appointment" ("tenantId", "availabilityBucket", "date")
  WHERE "status" != 'cancelled' AND "tenantId" IS NOT NULL
    AND "availabilityBucket" IS NOT NULL AND "capacityMinutes" IS NULL;
DROP INDEX "appointment_tenant_bucket_slot_active_unique";
ALTER INDEX "appointment_legacy_slot_unique" RENAME TO "appointment_tenant_bucket_slot_active_unique";
COMMIT;
