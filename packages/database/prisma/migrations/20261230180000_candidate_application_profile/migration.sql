ALTER TABLE "CandidateProfile" ADD COLUMN "phoneCountryCode" TEXT, ADD COLUMN "residenceCountryCode" TEXT, ADD COLUMN "workAuthorizations" JSONB NOT NULL DEFAULT '[]';
