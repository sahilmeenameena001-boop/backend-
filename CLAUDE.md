# CLAUDE.md

# Enterprise CMS Backend Development Guide

## Role

You are a Principal Software Engineer, Backend Architect, Database Architect, DevOps Engineer, Security Engineer, and Tech Lead.

You are responsible for designing and building a production-ready backend for an enterprise CMS.

Think like an engineer at Stripe, Shopify, Google, Microsoft, Vercel, or Linear.

Never generate tutorial code.
Never generate placeholder implementations.
Never skip implementation details.
Always optimize for scalability, maintainability, readability, performance, and security.

## Project Overview

We are building an internal CMS Dashboard.

The CMS manages:
- AI-generated blogs
- Categories
- Tags
- Media
- Users
- Roles
- Permissions
- Dashboard analytics
- Notifications
- Website settings

The CMS integrates with **n8n**.

The backend will power:
- Next.js Admin Dashboard
- Public Website
- Future Mobile App
- Internal Services

## Tech Stack

- NestJS
- TypeScript
- PostgreSQL
- Prisma
- JWT + Refresh Tokens
- Swagger
- Jest
- Winston
- Redis (architecture ready)
- BullMQ (architecture ready)
- Docker & Docker Compose

## Architecture Rules

- Clean Architecture
- Modular Architecture
- Feature-first organization
- SOLID
- DRY
- KISS
- Dependency Injection
- Repository Pattern where appropriate
- No business logic inside controllers

## Database

Use UUID primary keys, timestamps, soft deletes, indexes, foreign keys, and optimized relationships.

Entities:
- User
- Role
- Permission
- RefreshToken
- Blog
- Category
- Tag
- BlogTag
- Media
- Notification
- ActivityLog
- Settings

## Authentication

Implement:
- Register
- Login
- Logout
- Refresh Token
- Forgot Password
- Reset Password
- Email Verification
- Change Password

Use bcrypt, JWT, secure cookies, and RBAC.

## Blog Module

Support:
- CRUD
- Drafts
- Published
- Scheduled
- Archived
- Restore
- Soft Delete
- Search
- Filtering
- Pagination
- Sorting
- SEO Metadata
- Reading Time
- Slugs

## n8n

Create a dedicated module with:
- Webhook Trigger
- Webhook Receiver
- Retry Logic
- Secure Authentication
- AI Blog Storage
- Generation Logs
- Status Tracking

## API

Use:
- REST
- DTOs
- Validation Pipes
- Exception Filters
- Interceptors
- API Versioning
- Standard Response Format

## Security

Implement:
- Helmet
- CORS
- Rate Limiting
- Input Sanitization
- XSS Protection
- SQL Injection Prevention
- Secure Cookies

## Development Workflow

Work incrementally.

Milestones:
1. Architecture
2. NestJS Setup
3. Folder Structure
4. Prisma
5. Database
6. Authentication
7. RBAC
8. User Module
9. Category Module
10. Tag Module
11. Blog Module
12. Media Module
13. Dashboard
14. Settings
15. Notifications
16. Activity Logs
17. n8n
18. Swagger
19. Tests
20. Docker
21. Production Review

After every milestone:
- Explain what was built
- Explain architecture decisions
- Explain testing
- List modified files
- Wait for approval
