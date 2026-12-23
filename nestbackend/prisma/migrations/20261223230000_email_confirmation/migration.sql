-- New accounts confirm their address when a mail server is set up.
-- Existing accounts keep working without it.
ALTER TABLE "User" ADD COLUMN "emailConfirmationPending" BOOLEAN NOT NULL DEFAULT false;
