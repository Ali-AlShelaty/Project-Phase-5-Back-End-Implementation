# Arabati API and data model

The React provider calls `GET /api/state` for the current session and the data that session may see. It sends each action to the matching route in `src/services/endpoints.js`. Express validates the request, identifies the account from its session cookie and checks the action against the current database records. The client applies the updated server response and refreshes on window focus and periodically while open.

## MongoDB collections

| Collection | Contents and constraints |
| --- | --- |
| `users` | Customer, vendor and admin accounts. A unique index enforces normalized email. Passwords use scrypt and a per-account salt. |
| `carts` | One listing per vendor. Includes cities, menu, packages, blocked local dates and optional JPG or PNG up to 5 MiB. |
| `bookings` | Participant IDs, event details, package snapshot and status history. A partial unique index allows one Accepted booking per cart and date. |
| `reviews` | A unique booking ID for each verified review. |
| `reports` | Flagged listings or reviews, evidence and moderation decisions. |
| `notifications` | Alerts and read status scoped to the signed-in recipient. |
| `audit` | Administrator actions, affected records and reasons. |
| `sessions`, `resetTokens` | Digests of randomly generated tokens and expiry indexes. Password changes, recovery and suspension invalidate affected sessions. |
| `loginAttempts`, `rateLimits` | Expiring failed-login records and request counters. |
| `metadata` | Bootstrap flag, sequence, data revision and a shared document updated in each transaction. |

MongoDB transactions serialize writes to the shared metadata document and retry write conflicts. A vendor’s decision, competing declines, booking history and alerts commit together. A booking saves a copy of its package so later listing edits preserve the agreed price and details. The store loads the application records as a snapshot for rule evaluation and writes only the changed documents. This approach suits the milestone dataset.

All prices use SAR. Event dates and times use Asia/Riyadh. Accepting a request reserves the full date. An eligible cancellation releases it. A completed event can receive one review from the booking customer.

## Read routes

Responses for lists use `{ items, nextCursor }`. Supply the returned `cursor` for the following 20 records. Cart discovery also takes optional `city`, `category`, `date`, `budget` and `query` parameters.

| GET path | Access and response |
| --- | --- |
| `/api/health` | API and MongoDB availability |
| `/api/state` | State projected for the current viewer and session identity |
| `/api/carts`, `/api/carts/:id` | Public approved and active listings. Detail adds visible reviews. |
| `/api/me` | Current account profile |
| `/api/bookings`, `/api/bookings/:id` | Booking participants see their own records. Admin can inspect all. |
| `/api/vendor/listing` | Signed-in vendor’s listing |
| `/api/notifications` | Signed-in user’s alerts |
| `/api/admin/users`, `/api/admin/listings`, `/api/admin/applications`, `/api/admin/reports` | Admin record lists. Append `/:id` for a single record. Applications contain pending listings. |
| `/api/admin/audit` | Admin audit entries |

Public availability includes reserved dates. The public snapshot leaves out event and account details. Each signed-in participant gets the other party’s contact number when they have an accepted or completed booking together. Reports are available to their authors and administrators.

## Write routes

Send JSON with `Content-Type: application/json`. Successful requests return the viewer’s `state`, `userId`, `demoMode` and a `result` reference where applicable. Sign-in sets an HttpOnly session cookie. Sign-out invalidates it.

| Method and path | Required access and JSON fields |
| --- | --- |
| POST `/api/auth/register` | Public. `name`, `email`, `mobile`, `role` (customer or vendor), `password`, `terms`. |
| POST `/api/auth/login` | Public. `email`, `password`. |
| POST `/api/auth/logout` | Current session. Send an empty object. |
| POST `/api/auth/password-reset` | Public. `email`. The server delivers the link and returns an acknowledgement. |
| POST `/api/auth/password-reset/confirm` | Public with valid token. `token`, `password`, `confirm`. |
| PATCH `/api/me` | Current session. `name`, `mobile`. |
| PATCH `/api/me/password` | Current session. `current`, `password`, `confirm`. |
| POST `/api/bookings` | Customer. `cartId`, `packageId`, `date`, `time`, `city`, `venue`, `guests`, `duration`, `budget`, `terms`, optional `notes`. |
| PATCH `/api/bookings/:bookingId/decision` | Owning vendor. `status` (Accepted or Declined), optional `note`. |
| PATCH `/api/bookings/:bookingId/cancellation` | Owning customer. `reason`. |
| PATCH `/api/bookings/:bookingId/completion` | Owning vendor after the event ends. Send an empty object. |
| POST `/api/bookings/:bookingId/reviews` | Owning customer after completion. `rating`, `text`. |
| PUT `/api/vendor/listing` | Vendor. `cart` holds listing fields. Set `submit` to true to request verification. |
| POST `/api/vendor/availability` | Vendor. `date` toggles a block on an unreserved future date. |
| POST `/api/reports` | Signed-in user. `cartId`, `targetType` (listing or review), `targetId` for a review, `reason`, `details`. |
| PATCH `/api/admin/listings/:cartId/verification` | Administrator. `status` (Approved or Rejected), `checks` for approval and `reason` for rejection. |
| POST `/api/admin/moderation` | Administrator. `targetType`, `targetId`, `action` (suspend or restore), `reason`. |
| PATCH `/api/admin/reports/:reportId` | Administrator. `action` (dismiss, hide or suspend), `reason`. |
| PATCH `/api/notifications/read` | Signed-in user. Optional `id`. Omit it to mark all own alerts read. |

Validation errors use HTTP 422 with `message` and field-level feedback in `fields`. Missing sessions and incorrect passwords use 401. Disallowed role or ownership contexts use 403. Records outside a viewer’s read scope return 404. Throttled sign-ins and recovery requests use 429.
