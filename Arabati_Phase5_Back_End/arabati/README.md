# Arabati – Phase 5: Back-End Implementation

**SWE 363-01 · Term 261 · Team 20**

## 1. Project Overview

Arabati is a web-based platform that connects event organizers in Saudi Arabia's Eastern Province with mobile coffee, food, and dessert cart vendors.

The platform allows customers to discover carts, view menus and prices, check availability, and submit booking requests. Vendors can manage their listings, availability, and bookings, while administrators can verify vendors and monitor platform activity.

Phase 5 builds on the frontend developed in Phase 4 by implementing the backend, database integration, API communication, authentication, and server-side application logic.

## 2. Technologies Used

| Area | Technologies |
|---|---|
| Frontend | React, JavaScript, Vite, HTML, CSS |
| Backend | Node.js, Express.js |
| Database | MongoDB |
| API | REST API |
| Maps | Leaflet, OpenStreetMap |
| Email | Nodemailer (optional SMTP configuration) |
| Testing | Node.js Test Runner |
| Development | Docker Compose, Git, GitHub |

## 3. Main Features

### Customer
- Register and log in.
- Browse and search for available carts.
- Filter carts by city, category, date, and budget.
- View cart profiles, menus, packages, and reviews.
- Submit booking requests.
- Track booking statuses and history.
- Cancel eligible bookings.
- Submit reviews after completed events.
- Receive notifications and manage account information.

### Vendor
- Register and manage a vendor account.
- Create and update cart listings.
- Manage menus, packages, prices, and service areas.
- Submit listings for administrator verification.
- View incoming booking requests.
- Accept or decline booking requests.
- Manage availability and blocked dates.
- Complete bookings and track upcoming events.

### Administrator
- Review vendor applications.
- Approve or reject vendor listings.
- Manage user accounts and listings.
- Suspend and restore accounts or listings.
- Review and resolve reports.
- Monitor bookings.
- View administrative audit records.

## 4. Backend Architecture

The application uses a React frontend connected to an Express.js backend through REST API endpoints.

The main communication process is:

1. The React frontend sends an API request.
2. Express receives and validates the request.
3. The backend identifies the signed-in user through the session cookie.
4. Authorization rules check the user's role and record ownership.
5. The backend applies the requested operation and updates MongoDB.
6. The server returns the updated application state to the frontend.

### MongoDB Collections

The database contains the following main collections:

| Collection | Purpose |
|---|---|
| `users` | Customer, vendor, and administrator accounts |
| `carts` | Vendor listings, menus, packages, and availability |
| `bookings` | Booking information, status, and history |
| `reviews` | Customer reviews for completed bookings |
| `reports` | Reported listings and reviews |
| `notifications` | User notifications |
| `audit` | Administrator actions and decisions |
| `sessions` | User session information |
| `resetTokens` | Password-reset tokens |
| `loginAttempts` | Failed login records |
| `rateLimits` | Request rate-limit records |
| `metadata` | Application initialization and database revision information |

MongoDB transactions help maintain consistency when related records must be updated together.

## 5. Booking Workflow

The booking process follows these steps:

1. A customer selects a cart and submits a booking request.
2. The booking is initially assigned **Pending** status.
3. The vendor reviews the request.
4. The vendor accepts or declines the request.
5. Accepting a request reserves the cart's date and handles competing pending requests.
6. Customers and vendors can track booking updates.
7. After the event, the vendor can mark the booking as completed.
8. The customer can submit a review after completion.

Supported booking statuses:

- Pending
- Accepted
- Declined
- Cancelled
- Completed

Only one accepted booking is allowed for a cart on a particular date.

## 6. Security and Validation

The backend implements several security and validation mechanisms:

- Password hashing using scrypt with an individual salt.
- HTTP-only session cookies.
- Role-based access control.
- Record ownership verification.
- Input validation and field-level error responses.
- Login and request rate limiting.
- Single-use password-reset tokens with expiration.
- Restrictions on uploaded listing images.
- Protection of private user and booking information.
- Audit records for administrative actions.

## 7. Project Structure

```text
arabati/
├── public/
├── scripts/
│   └── dev.mjs
├── server/
│   ├── actions.js
│   ├── app.js
│   ├── index.js
│   ├── store.js
│   ├── validation.js
│   └── views.js
├── src/
│   ├── components/
│   ├── context/
│   ├── data/
│   ├── domain/
│   ├── layouts/
│   ├── pages/
│   ├── services/
│   ├── App.jsx
│   ├── main.jsx
│   └── styles.css
├── tests/
│   ├── api.integration.js
│   ├── business-rules.test.js
│   └── views.test.js
├── docs/
├── qa/
├── .env.example
├── compose.yaml
├── index.html
├── package.json
└── package-lock.json
```

## 8. Installation and Setup

### Requirements

- Node.js 22.12 or newer.
- npm.
- Docker Desktop with Docker Compose.
- Git.

### Step 1: Clone the Repository

```bash
git clone YOUR_REPOSITORY_URL
cd arabati
```

### Step 2: Install Dependencies

```bash
npm install
```

### Step 3: Configure Environment Variables

Create a `.env` file using `.env.example` as a starting point.

The local demo configuration includes:

```env
MONGODB_URI=mongodb://127.0.0.1:27017/arabati?replicaSet=rs0&directConnection=true
SEED_DEMO=true
PORT=3001
```

Keep real credentials and private configuration out of GitHub.

### Step 4: Start MongoDB

Run:

```bash
docker compose up -d
```

The provided Docker Compose configuration starts MongoDB 8 with a replica set, which is required for the application's transaction support.

### Step 5: Start the Application

Run:

```bash
npm run dev
```

This command starts both the Express backend and the Vite frontend.

The usual local addresses are:

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:3001`

## 9. Testing

The project includes automated tests for application rules, data views, and API integration.

Run the main automated test suite:

```bash
npm test
```

Run the API integration tests separately:

```bash
npm run test:integration
```

Build the frontend:

```bash
npm run build
```

The validation documentation records 32 passing automated tests and browser checks, including booking workflows, vendor verification, administration, and responsive layouts.

See `docs/VALIDATION.md` for the detailed validation results and limitations.

## 10. Available npm Scripts

| Command | Description |
|---|---|
| `npm run dev` | Starts the backend and frontend in development mode |
| `npm run dev:api` | Starts the backend in watch mode |
| `npm start` | Starts the backend server |
| `npm run build` | Builds the frontend |
| `npm run preview` | Starts the production build through the configured start command |
| `npm test` | Runs the main automated test suite |
| `npm run test:integration` | Runs API integration tests |

## 11. Team Information

**Course:** SWE 363 – Web Engineering & Development  
**Section:** 01  
**Term:** 261  
**Team:** 20  
**Project:** Arabati

| Team Member | KFUPM ID |
|---|---|
| Mhammed Basel Aboalsaud | 202254380 |
| Ali Jihad Alshelaty | 202155070 |
| Rayan Yasir Albakistani | 202168230 |

## 12. Documentation

Additional project documentation is available in the `docs/` folder:

- `ARCHITECTURE.md` – API structure, database collections, routes, and data model.
- `SCREEN_COVERAGE.md` – Screen and workflow coverage.
- `VALIDATION.md` – Automated and browser validation results.
- `RUBRIC.md` – Project rubric evidence.
- `INDIVIDUAL_CONTRIBUTIONS.md` – Team contribution records.
- `THIRD_PARTY_NOTICES.md` – Third-party packages and licenses.

## 13. Project Scope

Phase 5 focuses on implementing the backend and connecting it to the frontend through REST APIs and MongoDB.

Phase 6 builds on this implementation by deploying the application and verifying its operation in a production environment.

## 14. Conclusion

Arabati provides a centralized platform for customers, vendors, and administrators to manage the process of discovering and booking mobile food and coffee carts.

Through backend integration, database management, authentication, and booking operations, Phase 5 advances Arabati from a frontend prototype into a full-stack application.
