# eBay API fixtures (synthetic)

These JSON files are **made-up test data** shaped exactly like responses from eBay's official APIs
(field names and types from eBay's OpenAPI contracts: Browse API v1.20.x, OAuth client-credentials grant,
Notification API `getPublicKey`). They are **not** real listings, sellers or prices.

"Kelvora" is a fictional brand. Barcodes use valid check digits so GTIN validation can be exercised.
They let the eBay provider, parser, matcher and error handling be tested without live credentials.
