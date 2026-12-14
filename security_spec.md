# MENTORY Firestore Security Specification

## 1. Data Invariants
- Every business document (`categories`, `products`, `suppliers`, `supplierProducts`, `customers`, `warehouses`, `inventoryMovements`, `stockCounts`, `purchaseOrders`, `purchaseReceipts`, `supplierBills`, `supplierPayments`, `quotations`, `salesOrders`, `invoices`, `customerPayments`, `salesReturns`, `documentSequences`, `notifications`, `auditLogs`, `mediaAssets`) MUST belong to a valid `organizationId` and can only be accessed by active members of that same organization.
- A user (`users/{uid}`) cannot assign themselves `owner` or `manager` privileges unless they are the bootstrapped administrator (`nathy202444@gmail.com`) with a verified email or hold a valid pending `invitations/{inviteId}` record created by the organization owner.
- A user cannot modify their own `role` or `organizationId` after creation.
- Product stock (`stockQty`, `reservedQty`, `warehouseStocks`) cannot be modified directly via product detail edits; stock mutations require an atomic `inventoryMovements` record (`existsAfter`) created in the same transaction.
- `inventoryMovements` and `auditLogs` are append-only immutable ledgers (no `update` or `delete` allowed from client SDKs).
- `mediaAssets` strictly prohibit storing image binaries/base64 and enforce `bucketName == 'mentory-assets'` and path scoping `${organizationId}/...`.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Fail with PERMISSION_DENIED)
1. Unauthenticated read or write to `/products/prod_1`.
2. Signed-in user with `email_verified: false` attempting to create a product or user profile.
3. User from `org_A` attempting `get`, `list`, `create`, `update`, or `delete` on a product in `org_B`.
4. Non-owner user attempting to create `/users/{uid}` with `role: 'owner'` without an invitation.
5. `sales_staff` user attempting to update their own `/users/{uid}` document to `role: 'owner'`.
6. `sales_staff` user attempting to create or delete a `products` or `suppliers` document.
7. `inventory_staff` user attempting to update `organizationSettings` or `invitations`.
8. Editing `/products/{productId}` to change `stockQty` directly without writing a matching `/inventoryMovements/{lastMovementId}` in the same transaction.
9. Shadow field injection: sending `{ ..., isSuperAdmin: true }` in a `products` or `users` write.
10. Resource poisoning: document ID > 128 chars or containing `../` or invalid characters.
11. Client-supplied timestamp spoofing on `createdAt` or `updatedAt` (`createdAt != request.time`).
12. Attempting to update or delete an immutable `auditLogs` or `inventoryMovements` document.
