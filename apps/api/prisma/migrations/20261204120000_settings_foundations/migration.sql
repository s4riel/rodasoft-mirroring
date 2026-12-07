-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'INVITED');

-- AlterTable: a membership can wait for its invitation (HU-CFG-02)
ALTER TABLE "memberships" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "memberships" ALTER COLUMN "status" TYPE "MembershipStatus" USING ("status"::text::"MembershipStatus");
ALTER TABLE "memberships" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';

-- AlterTable: contact data and logo of the company (HU-CFG-01)
ALTER TABLE "companies" ADD COLUMN "phone" TEXT,
ADD COLUMN "email" TEXT,
ADD COLUMN "address" TEXT,
ADD COLUMN "logo_key" TEXT;

-- AlterTable: printed prefix and digits of a document series (HU-CFG-04)
ALTER TABLE "document_sequences" ADD COLUMN "prefix" TEXT,
ADD COLUMN "padding" INTEGER;

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_membership_id_idx" ON "invitations"("membership_id");

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;
