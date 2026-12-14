-- Year-end close (HU-CON-23): the cycle of the close and the data of the last reopening.
ALTER TABLE "fiscal_years"
  ADD COLUMN "close_cycle" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reopened_at" TIMESTAMPTZ(3),
  ADD COLUMN "reopened_by_id" UUID,
  ADD COLUMN "reopen_reason" TEXT;
