-- Optional contact fields: existing profiles remain valid.
ALTER TABLE "CandidateProfile"
ADD COLUMN "firstName" TEXT,
ADD COLUMN "lastName" TEXT,
ADD COLUMN "email" TEXT,
ADD COLUMN "phone" TEXT,
ADD COLUMN "linkedinUrl" TEXT,
ADD COLUMN "githubUrl" TEXT;

CREATE TYPE "FormInspectionStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

CREATE TABLE "ApplicationFormInspection" (
    "applicationId" TEXT NOT NULL,
    "status" "FormInspectionStatus" NOT NULL,
    "runId" TEXT NOT NULL,
    "requestedUrl" TEXT NOT NULL,
    "jobUrl" TEXT,
    "result" JSONB,
    "overrides" JSONB NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "inspectedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "error" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ApplicationFormInspection_pkey" PRIMARY KEY ("applicationId")
);

ALTER TABLE "ApplicationFormInspection"
ADD CONSTRAINT "ApplicationFormInspection_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
