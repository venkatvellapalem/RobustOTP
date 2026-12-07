-- Preserve legacy records; reconcile the optional v2 fingerprint column.
ALTER TABLE "OtpCode" ADD COLUMN IF NOT EXISTS "clientFingerprint" TEXT;

-- CreateTable
CREATE TABLE "robustotp_challenges" (
    "id" UUID NOT NULL,
    "tenantId" VARCHAR(64) NOT NULL,
    "subjectHash" VARCHAR(64) NOT NULL,
    "purpose" VARCHAR(32) NOT NULL,
    "bindingHash" VARCHAR(64) NOT NULL,
    "emailCiphertext" TEXT NOT NULL,
    "codeHash" VARCHAR(64) NOT NULL,
    "payloadHash" VARCHAR(64) NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(24) NOT NULL DEFAULT 'pending',
    "messageId" TEXT,

    CONSTRAINT "robustotp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "robustotp_grants" (
    "tokenHash" VARCHAR(64) NOT NULL,
    "challengeId" UUID NOT NULL,
    "tenantId" VARCHAR(64) NOT NULL,
    "purpose" VARCHAR(32) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),

    CONSTRAINT "robustotp_grants_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "robustotp_buckets" (
    "key" VARCHAR(64) NOT NULL,
    "hits" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "robustotp_buckets_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "robustotp_captchas" (
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "robustotp_captchas_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "robustotp_audit" (
    "id" UUID NOT NULL,
    "tenantId" VARCHAR(64) NOT NULL,
    "subjectHash" VARCHAR(64),
    "challengeId" UUID,
    "action" VARCHAR(40) NOT NULL,
    "reason" VARCHAR(64),
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "robustotp_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "robustotp_challenges_tenantId_subjectHash_purpose_createdAt_idx" ON "robustotp_challenges"("tenantId", "subjectHash", "purpose", "createdAt");

-- CreateIndex
CREATE INDEX "robustotp_challenges_expiresAt_idx" ON "robustotp_challenges"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "robustotp_challenges_tenantId_idempotencyKey_key" ON "robustotp_challenges"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "robustotp_grants_expiresAt_idx" ON "robustotp_grants"("expiresAt");

-- CreateIndex
CREATE INDEX "robustotp_buckets_expiresAt_idx" ON "robustotp_buckets"("expiresAt");

-- CreateIndex
CREATE INDEX "robustotp_captchas_expiresAt_idx" ON "robustotp_captchas"("expiresAt");

-- CreateIndex
CREATE INDEX "robustotp_audit_at_idx" ON "robustotp_audit"("at");

-- CreateIndex
CREATE INDEX "robustotp_audit_tenantId_at_idx" ON "robustotp_audit"("tenantId", "at");

-- AddForeignKey
ALTER TABLE "robustotp_grants" ADD CONSTRAINT "robustotp_grants_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "robustotp_challenges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

