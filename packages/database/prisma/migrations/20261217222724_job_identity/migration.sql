/*
  Warnings:

  - A unique constraint covering the columns `[identityKey]` on the table `JobPosting` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "JobPosting" ADD COLUMN     "identityKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "JobPosting_identityKey_key" ON "JobPosting"("identityKey");
