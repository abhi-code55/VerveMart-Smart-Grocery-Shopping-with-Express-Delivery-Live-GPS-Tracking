# Security Specification & Payload-First TDD (`security_spec.md`)

## 1. Data Invariants
1. **Identity Integrity**: A user cannot create an address, wishlist item, order, review, or support ticket under another user's `uid`.
2. **No Self-Privilege Escalation**: A user creating or updating their own `/users/{uid}` document cannot set `role` to `'admin'` (only the bootstrapped admin email with verified email or an existing admin in `/admins/{uid}` has admin privileges).
3. **PII Isolation**: `/users/{uid}` and `/users/{uid}/addresses/{addressId}` and `/notifications/{id}` are strictly readable only by the owning user or verified admin.
4. **Store Ownership Gate**: A user cannot create or modify `/products/{productId}` for a `storeId` unless they are the store's `ownerUid` or an admin.
5. **Order Terminal State Locking**: Once an order reaches `delivered`, `cancelled`, or `refunded`, non-admin users cannot mutate its status or payment amounts.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps on Firestore writes are validated against `request.time`.
7. **ID & Size Hardening**: All single-document path IDs match `^[a-zA-Z0-9_\-]+$` with `size() <= 128`, and every string field has bounded `.size()`.

## 2. The Dirty Dozen Adversarial Payloads
1. **Role Escalation**: `POST /users/attacker` with `{ "role": "admin", ... }` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection**: `POST /orders/ord1` with extra ghost field `{ "isPaidOverride": true, ... }` -> `PERMISSION_DENIED`.
3. **PII Cross-Read**: `GET /users/victim/addresses/addr1` as `attacker` -> `PERMISSION_DENIED`.
4. **Unverified Email Spoofing**: `POST /orders/ord2` with `email_verified: false` -> `PERMISSION_DENIED`.
5. **Forged Timestamp**: `POST /orders/ord3` with `createdAt` backdated client timestamp -> `PERMISSION_DENIED`.
6. **Cross-Customer Order Hijack**: `UPDATE /orders/ord1` by non-owner/non-store/non-partner attempting to change `customerId` -> `PERMISSION_DENIED`.
7. **Terminal State Mutation**: `UPDATE /orders/delivered_ord` setting `status: "order_placed"` as customer/partner -> `PERMISSION_DENIED`.
8. **Product Store Spoofing**: `POST /products/p1` with `storeId: "other_store"` where caller is not store owner -> `PERMISSION_DENIED`.
9. **Resource Poisoning ID**: `GET /products/<1500_char_string>` -> `PERMISSION_DENIED`.
10. **Blanket List Scraping**: `LIST /orders` without matching `customerId`, `storeOwnerId`, or `deliveryPartnerId` -> `PERMISSION_DENIED`.
11. **Delivery Partner Self-Verification**: `UPDATE /deliveryPartners/p1` setting `verificationStatus: "verified"` by partner -> `PERMISSION_DENIED`.
12. **Support Ticket Reply Injection**: `CREATE /supportTickets/t1` with `status: "resolved"` and `adminReply: "approved"` -> `PERMISSION_DENIED`.
