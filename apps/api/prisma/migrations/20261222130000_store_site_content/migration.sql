-- HU-TIE-04: content of the online store (banners, news, branch web details, contact messages)

-- CreateEnum
CREATE TYPE "StoreBannerPlacement" AS ENUM ('HOME', 'NEWS', 'ABOUT');

-- CreateTable
CREATE TABLE "store_banners" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "placement" "StoreBannerPlacement" NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "image_file" TEXT,
    "link_url" TEXT,
    "link_label" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "starts_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

CONSTRAINT "store_banners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_news_posts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "image_file" TEXT,
    "video_url" TEXT,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

CONSTRAINT "store_news_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_branch_profiles" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "is_visible" BOOLEAN NOT NULL DEFAULT true,
    "whatsapp" TEXT,
    "opening_hours" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

CONSTRAINT "store_branch_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_contact_messages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "store_contact_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "store_banners_company_id_placement_is_published_idx" ON "store_banners"("company_id", "placement", "is_published");

-- CreateIndex
CREATE INDEX "store_news_posts_company_id_is_published_published_at_idx" ON "store_news_posts"("company_id", "is_published", "published_at");

-- CreateIndex
CREATE UNIQUE INDEX "store_news_posts_company_id_slug_key" ON "store_news_posts"("company_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "store_branch_profiles_branch_id_key" ON "store_branch_profiles"("branch_id");

-- CreateIndex
CREATE INDEX "store_branch_profiles_company_id_idx" ON "store_branch_profiles"("company_id");

-- CreateIndex
CREATE INDEX "store_contact_messages_company_id_created_at_idx" ON "store_contact_messages"("company_id", "created_at");

-- AddForeignKey
ALTER TABLE "store_banners" ADD CONSTRAINT "store_banners_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_news_posts" ADD CONSTRAINT "store_news_posts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_branch_profiles" ADD CONSTRAINT "store_branch_profiles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_branch_profiles" ADD CONSTRAINT "store_branch_profiles_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_contact_messages" ADD CONSTRAINT "store_contact_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
