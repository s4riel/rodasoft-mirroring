-- Google registration with admin approval (HU-BC-14): PENDING/REJECTED memberships without a role; invitations and password resets go away.
CREATE TYPE "MembershipStatus_new" AS ENUM ('ACTIVE', 'INACTIVE', 'PENDING', 'REJECTED');
ALTER TABLE "memberships" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "memberships"
  ALTER COLUMN "status" TYPE "MembershipStatus_new"
  USING (CASE WHEN "status"::text = 'INVITED' THEN 'PENDING' ELSE "status"::text END)::"MembershipStatus_new";
ALTER TABLE "memberships" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
DROP TYPE "MembershipStatus";
ALTER TYPE "MembershipStatus_new" RENAME TO "MembershipStatus";

ALTER TABLE "memberships"
  ALTER COLUMN "role_id" DROP NOT NULL,
  ADD COLUMN "requested_at" TIMESTAMPTZ(3),
  ADD COLUMN "approved_by" UUID,
  ADD COLUMN "approved_at" TIMESTAMPTZ(3),
  ADD COLUMN "rejected_by" UUID,
  ADD COLUMN "rejected_at" TIMESTAMPTZ(3);

-- the pending invitations of the old model become access requests
UPDATE "memberships" SET "requested_at" = "created_at", "role_id" = NULL WHERE "status" = 'PENDING';

DROP TABLE "invitations";
DROP TABLE "password_resets";
