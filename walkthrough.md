# Security Summary

MENTORY enforces organization-scoped access control, role-based permissions, and server-verified media storage across the application:

- **Supabase Storage Ownership & Authorization (`/server.ts`)**: All uploaded product, category, business logo, supplier, and user avatar images are stored in the private `mentory-assets` Supabase Storage bucket and served through short-lived signed URLs after verifying the caller's Firebase ID token and organization membership. Before uploading or replacing an image, `/api/storage/upload` parses `replaceStoragePath` and confirms the caller has permission to modify that specific organization and entity path, rejecting unauthorized cross-user or cross-entity replacements with HTTP `403`.
- **Suspended User Isolation (`/src/context/AuthContext.tsx`, `/src/pages/AuthGatePage.tsx`, `/src/App.tsx`)**: Firestore listeners for organization data, settings, operational notifications, and workspace modules only attach when `userProfile.status === 'active'`. Suspended accounts are blocked at the auth gate with a dedicated notice and sign-out control.
- **Role-Based Permission Enforcement (`AppShell.tsx`, `App.tsx`, `DashboardPage.tsx`, `ProductsPage.tsx`, `ProductDetailPage.tsx`, `ReportsAnalyticsView.tsx`)**: Navigation items, workspace routes, global search results, cost/margin/valuation metrics, financial gross profit reports, and audit logs are strictly gated by `can(...)` permissions (`view_financial_reports`, `view_audit_logs`, `manage_products`, `manage_purchases`, `manage_sales`, `adjust_stock`). Sales staff cannot view purchase costs, gross margins, stock valuation, supplier purchase history, or audit logs.
- **Query Safety & Accurate Financial Calculations (`AuthContext.tsx`, `SettingsPage.tsx`, `inventoryService.ts`, `DashboardPage.tsx`, `ReportsAnalyticsView.tsx`)**: Composite Firestore `where(...) + orderBy(...)` queries and dual-equality lookups that risk missing index errors were replaced with single-field scoped queries and client-side filtering/sorting. Dashboard and reporting calculations subtract returned invoice totals (`computeInvoiceReturnedTotal`), compute remaining balances via `computeInvoiceBalanceDue`, and adjust COGS for `returnedQuantity`.

## PoC Verification

The following automated build, static, logic, and runtime endpoint checks were executed after the final edit:

1. **TypeScript & Production Bundle Verification**:
   - `compile_applet`: `Build succeeded - the applet is compiled`
   - `lint_applet` (`tsc --noEmit`): `Linting completed successfully` (0 errors)

2. **Static Query & Storage Check**:
   - Command: `grep -rnIE "orderBy\(|firebase/storage" src server.ts`
   - Output: 0 unsafe `orderBy(` queries and 0 `firebase/storage` imports.

3. **CSV Import & Sales Return / Net COGS Unit Assertions**:
   - Command: `npx tsx -e` asserting `parseCsvText` (quoted commas/escaped quotes), `validateProductCsv` (valid row parsing, duplicate SKU rejection, negative number rejection, category/warehouse resolution), and `computeInvoiceReturnedTotal` / `computeInvoiceBalanceDue` / Net COGS on a partially returned invoice.
   - Output: `ALL_UNIT_ASSERTIONS_PASSED { parsedRows: 2, validCsvRows: 1, csvErrors: 3, returnedTotal: 110000, balanceDue: 60000, netCogs: 65000 }`

4. **Runtime Server & Auth Boundary Check**:
   - `GET http://127.0.0.1:3000/` -> `HTTP 200`
   - `GET http://127.0.0.1:3000/api/health` -> `{"ok":true,"service":"mentory-api"}` (`HTTP 200`)
   - `GET http://127.0.0.1:3000/api/storage/status` (unauthenticated) -> `{"error":"Missing Authorization Bearer token"}` (`HTTP 401`)
   - `POST http://127.0.0.1:3000/api/storage/upload` (unauthenticated) -> `{"error":"Missing Authorization Bearer token"}` (`HTTP 401`)
