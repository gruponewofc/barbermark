import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const leads = sqliteTable("leads", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  instagram: text("instagram").notNull(),
  revenue: text("revenue").notNull(),
  open: text("barbershop_open").notNull(),
  registration: text("has_cnpj_mei").notNull(),
  createdAt: text("created_at").notNull(),
});
