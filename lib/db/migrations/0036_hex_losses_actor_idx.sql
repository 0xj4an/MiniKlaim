-- Index hex_losses by actor for the B055 companion-capture count (lib/fairConquests.ts).
-- Reverse: DROP INDEX "hex_losses_actor_idx";
CREATE INDEX "hex_losses_actor_idx" ON "hex_losses" USING btree ("actor","created_at");