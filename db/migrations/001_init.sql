-- v0-original의 prisma/schema.prisma에서 생성한 초기 스키마입니다.
--   npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
-- 이 파일은 고치지 말고, 이후 스키마 변경은 번호를 올린 새 파일로 추가합니다.

-- CreateEnum
CREATE TYPE "account_role" AS ENUM ('USER', 'OWNER');

-- CreateEnum
CREATE TYPE "message_type" AS ENUM ('image', 'request', 'proposal', 'text', 'payment', 'result', 'accept');

-- CreateEnum
CREATE TYPE "order_status_enum" AS ENUM ('PENDING', 'PAID', 'SENT', 'WORKING', 'DELIVERY', 'COMPLETE', 'SETTLEMENT', 'CANCELLED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "provider_type" AS ENUM ('GOOGLE', 'KAKAO', 'APPLE');

-- CreateEnum
CREATE TYPE "reformer_status_enum" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "room_type" AS ENUM ('FEED', 'REQUEST', 'PROPOSAL');

-- CreateEnum
CREATE TYPE "sender_type" AS ENUM ('USER', 'OWNER');

-- CreateEnum
CREATE TYPE "target_type_enum" AS ENUM ('REQUEST', 'PROPOSAL', 'ITEM', 'FEED');

-- CreateEnum
CREATE TYPE "chat_target_type_enum" AS ENUM ('REQUEST', 'PROPOSAL');

-- CreateTable
CREATE TABLE "banner" (
    "banner_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "image_url" VARCHAR(256) NOT NULL,
    "sort_order" INTEGER DEFAULT 0,
    "is_active" BOOLEAN DEFAULT true,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "banner_pkey" PRIMARY KEY ("banner_id")
);

-- CreateTable
CREATE TABLE "cart" (
    "cart_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "item_id" UUID,
    "user_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "options_hash" VARCHAR(128),

    CONSTRAINT "cart_pkey" PRIMARY KEY ("cart_id")
);

-- CreateTable
CREATE TABLE "category" (
    "category_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "parent_id" UUID,
    "name" VARCHAR(50) NOT NULL,
    "depth" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "category_pkey" PRIMARY KEY ("category_id")
);

-- CreateTable
CREATE TABLE "chat_message" (
    "message_id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "chat_room_id" UUID NOT NULL,
    "sender_id" UUID,
    "sender_type" "sender_type",
    "message_type" "message_type" NOT NULL,
    "text_content" TEXT,
    "payload" JSONB,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_message_pkey" PRIMARY KEY ("message_id")
);

-- CreateTable
CREATE TABLE "chat_proposal" (
    "chat_proposal_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "message_id" UUID NOT NULL,
    "is_accepted" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT,
    "price" INTEGER,
    "delivery" INTEGER,
    "expected_working" INTEGER,
    "image" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "content" TEXT,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_proposal_pkey" PRIMARY KEY ("chat_proposal_id")
);

-- CreateTable
CREATE TABLE "chat_request" (
    "chat_request_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "message_id" UUID NOT NULL,
    "title" TEXT,
    "image" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "content" TEXT,
    "min_budget" INTEGER,
    "max_budget" INTEGER,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_request_pkey" PRIMARY KEY ("chat_request_id")
);

-- CreateTable
CREATE TABLE "chat_room" (
    "chat_room_id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "owner_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "last_message_id" UUID,
    "owner_last_read_id" UUID,
    "requester_last_read_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "owner_unread_count" INTEGER NOT NULL DEFAULT 0,
    "requester_unread_count" INTEGER NOT NULL DEFAULT 0,
    "target_payload" JSONB,
    "type" "room_type" NOT NULL,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_room_pkey" PRIMARY KEY ("chat_room_id")
);

-- CreateTable
CREATE TABLE "delivery_address" (
    "delivery_address_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "postal_code" VARCHAR(200) NOT NULL,
    "address" VARCHAR(200) NOT NULL,
    "address_detail" VARCHAR(200),
    "is_default" BOOLEAN DEFAULT false,
    "user_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "address_name" VARCHAR(50),
    "recipient" VARCHAR(100),
    "phone" VARCHAR(50),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_address_pkey" PRIMARY KEY ("delivery_address_id")
);

-- CreateTable
CREATE TABLE "feed" (
    "feed_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "is_pinned" BOOLEAN DEFAULT false,

    CONSTRAINT "feed_pkey" PRIMARY KEY ("feed_id")
);

-- CreateTable
CREATE TABLE "feed_photo" (
    "feed_photo_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "feed_id" UUID NOT NULL,
    "content" VARCHAR(256),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "photo_order" INTEGER,

    CONSTRAINT "feed_photo_pkey" PRIMARY KEY ("feed_photo_id")
);

-- CreateTable
CREATE TABLE "item" (
    "item_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "title" VARCHAR(50),
    "content" TEXT,
    "price" DECIMAL,
    "delivery" DECIMAL,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "owner_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "avg_star" DECIMAL,
    "review_count" INTEGER,

    CONSTRAINT "item_pkey" PRIMARY KEY ("item_id")
);

-- CreateTable
CREATE TABLE "item_photo" (
    "item_photo_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "item_id" UUID NOT NULL,
    "content" VARCHAR(256),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "photo_order" INTEGER,

    CONSTRAINT "item_photo_pkey" PRIMARY KEY ("item_photo_id","item_id")
);

-- CreateTable
CREATE TABLE "option_group" (
    "option_group_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "item_id" UUID NOT NULL,
    "name" VARCHAR(100),
    "sort_order" INTEGER,

    CONSTRAINT "option_group_pkey" PRIMARY KEY ("option_group_id")
);

-- CreateTable
CREATE TABLE "option_item" (
    "option_item_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "option_group_id" UUID NOT NULL,
    "name" VARCHAR(100),
    "extra_price" INTEGER,
    "sort_order" INTEGER,
    "quantity" INTEGER,

    CONSTRAINT "option_item_pkey" PRIMARY KEY ("option_item_id")
);

-- CreateTable
CREATE TABLE "order" (
    "order_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "status" "order_status_enum",
    "reformer_address" UUID,
    "target_type" "target_type_enum",
    "target_id" UUID,
    "price" DECIMAL,
    "delivery_fee" DECIMAL,
    "content" TEXT,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "owner_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "receipt_id" UUID,
    "quantity" INTEGER DEFAULT 1,
    "tracking_number" VARCHAR(50),
    "chat_room_id" UUID,

    CONSTRAINT "order_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "order_option" (
    "order_option_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "order_id" UUID NOT NULL,
    "option_item_id" UUID NOT NULL,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_option_pkey" PRIMARY KEY ("order_option_id","order_id","option_item_id")
);

-- CreateTable
CREATE TABLE "owner" (
    "owner_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "email" VARCHAR(30),
    "hashed" VARCHAR(256),
    "name" VARCHAR(50),
    "nickname" VARCHAR(50),
    "phone" VARCHAR(50),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "age_confirmed_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "terms_agreed_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "privacy_opt_in_at" TIMESTAMP(6),
    "status" "reformer_status_enum" NOT NULL DEFAULT 'PENDING',
    "profile_photo" VARCHAR(256),
    "bio" TEXT,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "avg_star" DECIMAL,
    "review_count" INTEGER,
    "trade_count" INTEGER,
    "search_vector" tsvector,

    CONSTRAINT "owner_pkey" PRIMARY KEY ("owner_id")
);

-- CreateTable
CREATE TABLE "owner_wish" (
    "wish_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "owner_id" UUID NOT NULL,
    "reform_request_id" UUID NOT NULL,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "owner_wish_pkey" PRIMARY KEY ("wish_id")
);

-- CreateTable
CREATE TABLE "reform_proposal" (
    "reform_proposal_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "title" VARCHAR(50),
    "content" TEXT,
    "price" DECIMAL,
    "delivery" DECIMAL,
    "expected_working" DECIMAL,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "owner_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "avg_star" DECIMAL DEFAULT 0,
    "review_count" INTEGER,

    CONSTRAINT "reform_proposal_pkey" PRIMARY KEY ("reform_proposal_id")
);

-- CreateTable
CREATE TABLE "reform_proposal_photo" (
    "reform_proposal_photo_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "reform_proposal_id" UUID NOT NULL,
    "content" VARCHAR(256),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "photo_order" INTEGER,

    CONSTRAINT "reform_proposal_photo_pkey" PRIMARY KEY ("reform_proposal_photo_id","reform_proposal_id")
);

-- CreateTable
CREATE TABLE "reform_request" (
    "reform_request_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "title" VARCHAR(50),
    "content" TEXT,
    "min_budget" DECIMAL,
    "max_budget" DECIMAL,
    "due_date" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "user_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,

    CONSTRAINT "reform_request_pkey" PRIMARY KEY ("reform_request_id")
);

-- CreateTable
CREATE TABLE "reform_request_photo" (
    "reform_request_photo_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "reform_request_id" UUID NOT NULL,
    "content" VARCHAR(256),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "photo_order" INTEGER,

    CONSTRAINT "reform_request_photo_pkey" PRIMARY KEY ("reform_request_photo_id","reform_request_id")
);

-- CreateTable
CREATE TABLE "reformer_auth" (
    "reformer_auth" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "owner_id" UUID NOT NULL,
    "portfolio" TEXT,
    "photo" TEXT[],
    "business_number" VARCHAR(20),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reformer_auth_pkey" PRIMARY KEY ("reformer_auth","owner_id")
);

-- CreateTable
CREATE TABLE "review" (
    "review_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "user_id" UUID,
    "owner_id" UUID,
    "star" SMALLINT,
    "content" TEXT,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "order_id" UUID NOT NULL,

    CONSTRAINT "review_pkey" PRIMARY KEY ("review_id")
);

-- CreateTable
CREATE TABLE "review_photo" (
    "review_photo_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "content" VARCHAR(256),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "review_id" UUID NOT NULL,
    "photo_order" INTEGER,

    CONSTRAINT "review_photo_pkey" PRIMARY KEY ("review_photo_id")
);

-- CreateTable
CREATE TABLE "social_account" (
    "social_account_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "provider" "provider_type" NOT NULL,
    "provider_id" TEXT NOT NULL,
    "role" "account_role" NOT NULL,
    "user_id" UUID,
    "owner_id" UUID,

    CONSTRAINT "social_account_pkey" PRIMARY KEY ("social_account_id")
);

-- CreateTable
CREATE TABLE "user" (
    "user_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "email" VARCHAR(30),
    "hashed" VARCHAR(256),
    "name" VARCHAR(50),
    "nickname" VARCHAR(50),
    "phone" VARCHAR(50),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "age_confirmed_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "terms_agreed_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "privacy_opt_in_at" TIMESTAMP(6),
    "profile_photo" VARCHAR(256),

    CONSTRAINT "user_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "user_wish" (
    "wish_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "target_type" "target_type_enum",
    "target_id" UUID,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_wish_pkey" PRIMARY KEY ("wish_id")
);

-- CreateTable
CREATE TABLE "cart_option" (
    "cart_option_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "cart_id" UUID NOT NULL,
    "option_item_id" UUID NOT NULL,

    CONSTRAINT "cart_option_pkey" PRIMARY KEY ("cart_option_id")
);

-- CreateTable
CREATE TABLE "quote_photo" (
    "quote_photo_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "content" VARCHAR(100),
    "created_at" DATE,
    "photo_order" INTEGER,
    "updated_at" DATE,
    "order_id" UUID,

    CONSTRAINT "quote_photo_pk" PRIMARY KEY ("quote_photo_id")
);

-- CreateTable
CREATE TABLE "receipt" (
    "receipt_id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "created_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP,
    "payment_status" VARCHAR(255),
    "payment_method" VARCHAR(20),
    "payment_gateway" VARCHAR(20),
    "transaction" TEXT,
    "receipt_number" VARCHAR(20),
    "total_amount" DECIMAL,
    "delivery_address" VARCHAR(255),
    "delivery_address_detail" VARCHAR(255),
    "delivery_address_name" VARCHAR(50),
    "delivery_phone" VARCHAR(20),
    "delivery_postal_code" VARCHAR(10),
    "delivery_recipient_name" VARCHAR(50),
    "approved_at" TIMESTAMP(6),

    CONSTRAINT "receipt_pkey" PRIMARY KEY ("receipt_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uniq_cart_user_item_options_hash" ON "cart"("user_id", "item_id", "options_hash");

-- CreateIndex
CREATE INDEX "chat_message_chat_room_id_idx" ON "chat_message"("chat_room_id");

-- CreateIndex
CREATE INDEX "chat_proposal_message_id_idx" ON "chat_proposal"("message_id");

-- CreateIndex
CREATE INDEX "chat_request_message_id_idx" ON "chat_request"("message_id");

-- CreateIndex
CREATE INDEX "chat_room_owner_id_idx" ON "chat_room"("owner_id");

-- CreateIndex
CREATE INDEX "chat_room_requester_id_idx" ON "chat_room"("requester_id");

-- CreateIndex
CREATE INDEX "idx_item_category" ON "item"("category_id");

-- CreateIndex
CREATE INDEX "idx_item_owner" ON "item"("owner_id");

-- CreateIndex
CREATE INDEX "idx_order_owner" ON "order"("owner_id");

-- CreateIndex
CREATE INDEX "idx_order_status" ON "order"("status");

-- CreateIndex
CREATE INDEX "idx_order_user" ON "order"("user_id");

-- CreateIndex
CREATE INDEX "idx_order_receipt" ON "order"("receipt_id");

-- CreateIndex
CREATE INDEX "idx_order_chat_room" ON "order"("chat_room_id");

-- CreateIndex
CREATE UNIQUE INDEX "owner_email_unique" ON "owner"("email");

-- CreateIndex
CREATE UNIQUE INDEX "owner_nickname_unique" ON "owner"("nickname");

-- CreateIndex
CREATE UNIQUE INDEX "owner_phone_unique" ON "owner"("phone");

-- CreateIndex
CREATE INDEX "owner_search_idx" ON "owner" USING GIN ("search_vector");

-- CreateIndex
CREATE INDEX "idx_reform_proposal_owner" ON "reform_proposal"("owner_id");

-- CreateIndex
CREATE INDEX "idx_reform_request_user" ON "reform_request"("user_id");

-- CreateIndex
CREATE INDEX "idx_review_order" ON "review"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "social_account_owner_provider_key" ON "social_account"("owner_id", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "social_account_provider_identity_key" ON "social_account"("provider", "provider_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "social_account_user_provider_key" ON "social_account"("user_id", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "user_email_unique" ON "user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "user_nickname_unique" ON "user"("nickname");

-- CreateIndex
CREATE UNIQUE INDEX "user_phone_unique" ON "user"("phone");

-- CreateIndex
CREATE INDEX "idx_cart_option_cart" ON "cart_option"("cart_id");

-- CreateIndex
CREATE INDEX "idx_cart_option_item" ON "cart_option"("option_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_receipt_number_unique" ON "receipt"("receipt_number");

-- AddForeignKey
ALTER TABLE "cart" ADD CONSTRAINT "FK_user_TO_cart_1" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "FK_category_TO_category_1" FOREIGN KEY ("parent_id") REFERENCES "category"("category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_chat_room_id_fkey" FOREIGN KEY ("chat_room_id") REFERENCES "chat_room"("chat_room_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "chat_proposal" ADD CONSTRAINT "chat_proposal_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "chat_message"("message_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "chat_request" ADD CONSTRAINT "chat_request_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "chat_message"("message_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "chat_room" ADD CONSTRAINT "chat_room_last_message_id_fkey" FOREIGN KEY ("last_message_id") REFERENCES "chat_message"("message_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "chat_room" ADD CONSTRAINT "chat_room_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "chat_room" ADD CONSTRAINT "chat_room_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "user"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "delivery_address" ADD CONSTRAINT "FK_owner_TO_delivery_address_1" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "delivery_address" ADD CONSTRAINT "FK_user_TO_delivery_address_1" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "feed" ADD CONSTRAINT "FK_owner_TO_feed_1" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "feed_photo" ADD CONSTRAINT "FK_feed_TO_feed_photo_1" FOREIGN KEY ("feed_id") REFERENCES "feed"("feed_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item" ADD CONSTRAINT "FK_category_TO_item_1" FOREIGN KEY ("category_id") REFERENCES "category"("category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item" ADD CONSTRAINT "FK_owner_TO_item_1" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item_photo" ADD CONSTRAINT "FK_item_TO_item_photo_1" FOREIGN KEY ("item_id") REFERENCES "item"("item_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "option_group" ADD CONSTRAINT "FK_item_TO_option_group_1" FOREIGN KEY ("item_id") REFERENCES "item"("item_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "option_item" ADD CONSTRAINT "FK_option_group_TO_option_item_1" FOREIGN KEY ("option_group_id") REFERENCES "option_group"("option_group_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order" ADD CONSTRAINT "FK_owner_TO_order_1" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order" ADD CONSTRAINT "FK_user_TO_order_1" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order" ADD CONSTRAINT "fk_order_chat_room" FOREIGN KEY ("chat_room_id") REFERENCES "chat_room"("chat_room_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order" ADD CONSTRAINT "fk_receipt_to_order_1" FOREIGN KEY ("receipt_id") REFERENCES "receipt"("receipt_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_option" ADD CONSTRAINT "FK_option_item_TO_order_option_1" FOREIGN KEY ("option_item_id") REFERENCES "option_item"("option_item_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_option" ADD CONSTRAINT "FK_order_TO_order_option_1" FOREIGN KEY ("order_id") REFERENCES "order"("order_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "owner_wish" ADD CONSTRAINT "FK_owner_TO_owner_wish_1" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "owner_wish" ADD CONSTRAINT "FK_reform_request_TO_owner_wish_1" FOREIGN KEY ("reform_request_id") REFERENCES "reform_request"("reform_request_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reform_proposal" ADD CONSTRAINT "FK_category_TO_reform_proposal_1" FOREIGN KEY ("category_id") REFERENCES "category"("category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reform_proposal" ADD CONSTRAINT "FK_owner_TO_reform_proposal_1" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reform_proposal_photo" ADD CONSTRAINT "FK_reform_proposal_TO_reform_proposal_photo_1" FOREIGN KEY ("reform_proposal_id") REFERENCES "reform_proposal"("reform_proposal_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reform_request" ADD CONSTRAINT "FK_category_TO_reform_request_1" FOREIGN KEY ("category_id") REFERENCES "category"("category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reform_request" ADD CONSTRAINT "FK_user_TO_reform_request_1" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reform_request_photo" ADD CONSTRAINT "FK_reform_request_TO_reform_request_photo_1" FOREIGN KEY ("reform_request_id") REFERENCES "reform_request"("reform_request_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reformer_auth" ADD CONSTRAINT "FK_owner_TO_reformer_auth_1" FOREIGN KEY ("owner_id") REFERENCES "owner"("owner_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "review" ADD CONSTRAINT "fk_order_to_review_1" FOREIGN KEY ("order_id") REFERENCES "order"("order_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "review_photo" ADD CONSTRAINT "FK_review_TO_review_photo_1" FOREIGN KEY ("review_id") REFERENCES "review"("review_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "user_wish" ADD CONSTRAINT "FK_user_TO_user_wish_1" FOREIGN KEY ("user_id") REFERENCES "user"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "cart_option" ADD CONSTRAINT "FK_cart_TO_cart_option_1" FOREIGN KEY ("cart_id") REFERENCES "cart"("cart_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "cart_option" ADD CONSTRAINT "FK_option_item_TO_cart_option_1" FOREIGN KEY ("option_item_id") REFERENCES "option_item"("option_item_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "quote_photo" ADD CONSTRAINT "quote_photo_order_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "order"("order_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

