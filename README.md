# RobustOTP

Email OTP authentication built with Express, Prisma, and PostgreSQL. The project includes a browser interface, email delivery integrations, and verification endpoints.

[Demo](https://robust-otp-cytrus.vercel.app) | [Security and integration guide](https://robust-otp-cytrus.vercel.app/security)

![RobustOTP interface](assets/Robust-OTP.png)

## Features

- Email code generation and verification.
- Hashed OTP storage with expiry, attempt tracking, and verification state.
- Request rate limits on authentication routes.
- Brevo email delivery with SMTP configuration support.
- Local Express server and Vercel entry point.

## Local setup

Use Node.js 18 or later, npm, and a PostgreSQL database.

```bash
git clone https://github.com/venkatvellapalem/RobustOTP.git
cd RobustOTP
cp .env.example .env
npm ci
```

On Windows, copy `.env.example` to `.env` with `Copy-Item .env.example .env`.

Set `DATABASE_URL` to your development database. Configure `BREVO_API_KEY` and `EMAIL_FROM`, or the SMTP settings, for email delivery. The complete configuration template is [`.env.example`](.env.example).

```bash
npm run db:migrate
npm run dev
```

Open [localhost:3000](http://localhost:3000). Use a development database when applying migrations.

## Project structure

| Path | Purpose |
| --- | --- |
| `src/controllers/` | Authentication request handling |
| `src/services/` | OTP and email services |
| `src/repositories/` | Database access |
| `prisma/` | Database schemas and migrations |
| `public/` | Authentication interface and integration guide |
| `tests/` | Test script |

## Development

Run `npm test` for the included test script and `npm start` for the local server. Review the test configuration before using a shared database.

Email OTP is not phishing-resistant authentication. The integration guide describes this project's controls and intended use; deploying it requires reviewing configuration, email delivery, and operational requirements.
