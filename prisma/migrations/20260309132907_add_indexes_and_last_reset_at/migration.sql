-- AlterTable
ALTER TABLE "Store" ADD COLUMN "lastResetAt" DATETIME;

-- CreateIndex
CREATE INDEX "ActivityLog_storeId_action_idx" ON "ActivityLog"("storeId", "action");

-- CreateIndex
CREATE INDEX "Error404_storeId_group_status_idx" ON "Error404"("storeId", "group", "status");

-- CreateIndex
CREATE INDEX "Redirect_storeId_redirectType_idx" ON "Redirect"("storeId", "redirectType");

-- CreateIndex
CREATE INDEX "Redirect_storeId_createdBy_idx" ON "Redirect"("storeId", "createdBy");

-- CreateIndex
CREATE INDEX "Redirect_storeId_isActive_idx" ON "Redirect"("storeId", "isActive");

-- CreateIndex
CREATE INDEX "RedirectRule_storeId_isActive_priority_idx" ON "RedirectRule"("storeId", "isActive", "priority");
