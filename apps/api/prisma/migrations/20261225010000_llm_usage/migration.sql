CREATE TABLE "LlmUsage" (
    "userId" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "periodInputTokens" INTEGER NOT NULL DEFAULT 0,
    "periodOutputTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedQuotaLimit" INTEGER NOT NULL DEFAULT 100000,
    "providerQuotaRemaining" INTEGER,
    "tokenCountsEstimated" BOOLEAN NOT NULL DEFAULT false,
    "tokensSaved" INTEGER NOT NULL DEFAULT 0,
    "quotaResetAt" TIMESTAMP(3),
    "periodStartedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LlmUsage_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "LlmUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
