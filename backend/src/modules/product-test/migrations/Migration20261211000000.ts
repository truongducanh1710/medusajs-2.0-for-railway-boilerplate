import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261211000000 extends Migration {
  async up(): Promise<void> {
    // Shareable progress report for a product test (research → offer → creative
    // → test results → decisions). Read without login at the storefront route
    // /api/test-san-pham/<slug>?key=<view_key>; written via
    // /admin/product-test-reports. case_id is optional: when set, the public page
    // also pulls the live case data (proposal, costs, daily results, events).
    // The row with slug '_index' only carries the key for the list page.
    this.addSql(
      `CREATE TABLE IF NOT EXISTS product_test_report (id TEXT PRIMARY KEY, slug TEXT NOT NULL, title TEXT NOT NULL, case_id TEXT NULL, view_key TEXT NOT NULL, stage TEXT NULL, summary TEXT NULL, sections JSONB NOT NULL DEFAULT '[]', log JSONB NOT NULL DEFAULT '[]', updated_by TEXT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), deleted_at TIMESTAMPTZ NULL)`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_product_test_report_slug ON product_test_report(slug) WHERE deleted_at IS NULL`,
    );
  }

  async down(): Promise<void> {
    this.addSql(`DROP TABLE IF EXISTS product_test_report`);
  }
}
