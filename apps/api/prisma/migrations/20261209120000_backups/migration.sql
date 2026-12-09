-- HU-CFG-07: full-database backups (platform table, shared by every company).
CREATE TYPE "BackupStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'EXPIRED');
CREATE TYPE "BackupTrigger" AS ENUM ('SCHEDULED', 'MANUAL');

CREATE TABLE "backups" (
    "id" UUID NOT NULL,
    "status" "BackupStatus" NOT NULL DEFAULT 'RUNNING',
    "trigger" "BackupTrigger" NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "size_bytes" BIGINT,
    "storage_key" TEXT,
    "sha256" TEXT,
    "error" TEXT,
    "requested_by_id" UUID,
    "requested_by_company_id" UUID,

    CONSTRAINT "backups_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "backups_status_started_at_idx" ON "backups"("status", "started_at");
