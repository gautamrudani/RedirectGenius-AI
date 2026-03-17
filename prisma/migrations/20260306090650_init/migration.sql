-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" DATETIME,
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false
);

-- CreateTable
CREATE TABLE "Store" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shopDomain" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT 'FREE',
    "planActivatedAt" DATETIME,
    "email" TEXT,
    "name" TEXT,
    "timezone" TEXT DEFAULT 'UTC',
    "autoRedirectEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailNotifications" BOOLEAN NOT NULL DEFAULT true,
    "notificationEmail" TEXT,
    "notificationFrequency" TEXT NOT NULL DEFAULT 'DAILY',
    "customPageEnabled" BOOLEAN NOT NULL DEFAULT false,
    "aiAutoFixEnabled" BOOLEAN NOT NULL DEFAULT false,
    "aiConfidenceThreshold" REAL NOT NULL DEFAULT 0.8,
    "ignorePatterns" TEXT NOT NULL DEFAULT '[]',
    "tracked404sThisMonth" INTEGER NOT NULL DEFAULT 0,
    "aiSuggestionsUsed" INTEGER NOT NULL DEFAULT 0,
    "usagePeriodStart" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Redirect" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "shopifyRedirectId" TEXT,
    "sourcePath" TEXT NOT NULL,
    "targetPath" TEXT NOT NULL,
    "redirectType" TEXT NOT NULL DEFAULT 'PERMANENT',
    "createdBy" TEXT NOT NULL DEFAULT 'MANUAL',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "hitCount" INTEGER NOT NULL DEFAULT 0,
    "lastHitAt" DATETIME,
    "error404Id" TEXT,
    "ruleId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Redirect_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Redirect_error404Id_fkey" FOREIGN KEY ("error404Id") REFERENCES "Error404" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Redirect_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "RedirectRule" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Error404" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'UNRESOLVED',
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hitCount" INTEGER NOT NULL DEFAULT 0,
    "referrers" TEXT NOT NULL DEFAULT '[]',
    "userAgents" TEXT NOT NULL DEFAULT '[]',
    "aiSuggestedTarget" TEXT,
    "aiConfidence" REAL,
    "resolvedAt" DATETIME,
    "resolvedBy" TEXT,
    "group" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Error404_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RedirectRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sourcePattern" TEXT NOT NULL,
    "targetPattern" TEXT NOT NULL,
    "matchType" TEXT NOT NULL DEFAULT 'WILDCARD',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "matchCount" INTEGER NOT NULL DEFAULT 0,
    "lastMatchAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "RedirectRule_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "processedRows" INTEGER NOT NULL DEFAULT 0,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "errors" TEXT NOT NULL DEFAULT '[]',
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImportJob_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActivityLog_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Store_shopDomain_key" ON "Store"("shopDomain");

-- CreateIndex
CREATE UNIQUE INDEX "Redirect_shopifyRedirectId_key" ON "Redirect"("shopifyRedirectId");

-- CreateIndex
CREATE INDEX "Redirect_storeId_createdAt_idx" ON "Redirect"("storeId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Redirect_storeId_sourcePath_key" ON "Redirect"("storeId", "sourcePath");

-- CreateIndex
CREATE INDEX "Error404_storeId_status_idx" ON "Error404"("storeId", "status");

-- CreateIndex
CREATE INDEX "Error404_storeId_lastSeenAt_idx" ON "Error404"("storeId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "Error404_storeId_hitCount_idx" ON "Error404"("storeId", "hitCount");

-- CreateIndex
CREATE UNIQUE INDEX "Error404_storeId_path_key" ON "Error404"("storeId", "path");

-- CreateIndex
CREATE INDEX "RedirectRule_storeId_isActive_idx" ON "RedirectRule"("storeId", "isActive");

-- CreateIndex
CREATE INDEX "ActivityLog_storeId_createdAt_idx" ON "ActivityLog"("storeId", "createdAt");
