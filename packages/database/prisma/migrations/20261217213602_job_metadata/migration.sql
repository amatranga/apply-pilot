-- AlterTable
ALTER TABLE "JobPosting" ADD COLUMN     "metadata" JSONB;

-- AlterTable
ALTER TABLE "JobSourceRecord" ADD COLUMN     "providerMetadata" JSONB;
