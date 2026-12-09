-- Links of a bank movement: the statement line it was created from ("Crear comprobante") and the movement whose ITF it is.
ALTER TABLE "bank_movements" ADD COLUMN "statement_line_id" UUID,
ADD COLUMN "parent_movement_id" UUID;

ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_statement_line_id_fkey" FOREIGN KEY ("statement_line_id") REFERENCES "bank_statement_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_parent_movement_id_fkey" FOREIGN KEY ("parent_movement_id") REFERENCES "bank_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "bank_movements_statement_line_id_idx" ON "bank_movements"("statement_line_id");
CREATE INDEX "bank_movements_parent_movement_id_idx" ON "bank_movements"("parent_movement_id");

-- one live movement per statement line: a cancelled one frees the line
CREATE UNIQUE INDEX "bank_movements_statement_line_live_key" ON "bank_movements"("statement_line_id") WHERE "statement_line_id" IS NOT NULL AND "status" <> 'CANCELLED';
