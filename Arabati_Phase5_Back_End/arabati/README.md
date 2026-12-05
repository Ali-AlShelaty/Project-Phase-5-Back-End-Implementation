# Arabati – Phase 5

**SWE 363-01 · Term 261 · Team 20**

## Project Overview

Arabati is a web-based platform that connects event organizers in Saudi Arabia's Eastern Province with mobile coffee, food, and dessert cart vendors.

The platform allows customers to discover carts, view their menus and prices, check availability, and submit booking requests. Vendors can manage their listings, availability, and bookings, while administrators can verify vendors and monitor platform activity.

Phase 5 builds on the frontend developed in Phase 4 by focusing on backend functionality, data management, and integration between the frontend, server, and database.

## Technologies Used

### Frontend
- React
- JavaScript
- Vite
- HTML and CSS

### Backend
- Node.js
- Express.js
- REST API

### Database
- MongoDB

## Main Features

### 1. Customer
- Browse available carts.
- Search and filter carts.
- View vendor profiles, menus, prices, and reviews.
- Submit booking requests.
- Track booking status and history.
- Manage account information.

### 2. Vendor
- Manage vendor profile and cart information.
- Manage menu items and packages.
- View incoming booking requests.
- Accept or decline booking requests.
- Manage availability and blocked dates.
- Track upcoming and completed bookings.

### 3. Administrator
- Review vendor applications.
- Approve or reject vendor listings.
- Manage users and listings.
- Review and resolve reports.
- Monitor bookings and platform activity.

## Booking Workflow

The booking process follows these main steps:

1. A customer selects a cart and submits a booking request.
2. The request is initially marked as **Pending**.
3. The vendor reviews the request and accepts or declines it.
4. When accepted, the requested date is reserved for that cart.
5. Customers and vendors can track booking updates.
6. After the event, the booking can be marked as completed.

The supported booking statuses include Pending, Accepted, Declined, Cancelled, and Completed.

Only one accepted booking is allowed for a cart on a particular date.

## Backend and Database

The backend uses Node.js and Express.js to provide API endpoints for communication between the frontend and the server.

MongoDB is used to store application data, including:
- User accounts and roles.
- Vendor listings and menu information.
- Booking records and their statuses.
- Notifications and other application data.

The backend is responsible for processing requests and applying application rules before updating stored data.

## Running the Project Locally

Install Node.js 22.12 or newer.

Clone the project repository:

```bash
git clone YOUR_REPOSITORY_URL
```

Navigate to the project folder:

```bash
cd YOUR_PROJECT_FOLDER
```

Install dependencies:

```bash
npm install
```

Configure the required environment variables using the project's `.env.example` file. Do not upload real credentials or secrets to GitHub.

Start the development environment using the scripts configured in `package.json`:

```bash
npm run dev
```

If the backend is started separately, use the backend development command configured in the project.

## Team Information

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

## Project Scope

Phase 5 focuses on developing the application beyond the frontend prototype by introducing backend functionality, database integration, and communication between the frontend and backend.

The subsequent Phase 6 focuses on deploying the application and verifying the production environment.

## Conclusion

Arabati aims to simplify the process of finding and booking mobile food and coffee carts for events. By providing a centralized platform for customers, vendors, and administrators, the system makes the booking process more organized and accessible.
