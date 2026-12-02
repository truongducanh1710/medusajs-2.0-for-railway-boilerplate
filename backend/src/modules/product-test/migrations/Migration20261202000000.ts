import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261202000000 extends Migration {
  async up(): Promise<void> {
    // What each combo tier actually contains (main-product qty + gifts with
    // their unit cost) plus the calculator inputs, so everyone opening the card
    // sees the same breakdown instead of a per-browser localStorage draft.
    this.addSql(`
      ALTER TABLE product_test_proposal
        ADD COLUMN IF NOT EXISTS combo_detail JSONB NULL
    `);
  }

  async down(): Promise<void> {
    this.addSql(`
      ALTER TABLE product_test_proposal
        DROP COLUMN IF EXISTS combo_detail
    `);
  }
}
