-- One-time codes for signing in without the two-factor app.
ALTER TABLE "User" ADD COLUMN "totpRecoveryHashes" TEXT[] DEFAULT ARRAY[]::TEXT[];
