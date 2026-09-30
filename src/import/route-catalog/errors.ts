import { Schema } from "effect";

export class CatalogError extends Schema.TaggedErrorClass<CatalogError>()("RouteCatalog.Error", {
  operation: Schema.String,
  context: Schema.String,
  reason: Schema.String,
}) {}
export const catalogError = (operation: string, context: string) => (error: unknown) =>
  new CatalogError({ operation, context, reason: String(error) });
