-- Crew same-device hold: hash of the phone's random install id (lib/installId.ts), nullable, no backfill.
-- Reverse: ALTER TABLE players DROP COLUMN install_hash;
ALTER TABLE "players" ADD COLUMN "install_hash" text;