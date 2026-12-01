This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
"" 

## Canonical domain

Whisper's public origin is **https://whi-sper.me**. The original Vercel
hostname keeps serving and permanently redirects browser navigation to the
canonical domain; `/api/*` stays reachable there for older installs. Every
origin in the code comes from `shared/publicOrigins.ts` (web: `lib/siteUrl.ts`,
native: `whisper-native/lib/publicUrls.ts`). The migration, the dashboard
checklist and the rollback plan are in
[docs/DOMAIN-MIGRATION.md](docs/DOMAIN-MIGRATION.md).

## Shared anonymous identity and paid hints

Web, Expo and Supabase share one identity/consent/entitlement backend. The coordinated
migration sequence, strict public-name visibility change, required provider
configuration, staging checks, and safe rollback procedure are in
[docs/anonymous-identity-rollout.md](docs/anonymous-identity-rollout.md).
This code is not a substitute for applying and verifying migrations on the
selected Supabase project.
