# VeriScale

VeriScale helps shops that buy in bulk and sell in portions see their real profit and the stock they have left after every sale.

**Live app:** https://veri-scale-lac.vercel.app (create an account to use it)

## The problem it solves

A rice seller buys a bag for ₦80,000, then sells halves, quarters and twelfths at different prices. With a notebook, it is hard to know what each portion cost, how much profit it made, or how many bags remain.

If that seller sells a quarter bag for ₦23,000, VeriScale:

- works out the cost: ₦80,000 ÷ 4 = ₦20,000
- shows the profit: ₦3,000
- takes 0.25 of a bag out of stock

## Features

- **Record a sale** by product, portion, quantity, price and date. Undo, edit or delete it later, and the stock corrects itself.
- **Portions for each product**, such as full bag, 1/2, 1/4 or 1/12, plus kilos and packs. Selling twelve 1/12 portions uses up exactly one bag.
- **Sales and profit** for today, this week, this month, any month or any dates, with a breakdown by product.
- **Stock**: restock quickly, see the value of the goods you hold, and see products that are running low.
- **Private accounts**: Row Level Security in the database limits each user to their own records.

Profit here means selling price minus cost price. Other expenses, such as rent and transport, are not included.

## Built with

Next.js 16, React 19, TypeScript, Tailwind CSS 4 and Supabase (Auth and Postgres).

## Run it on your computer

You need Node.js 22 or newer and a free [Supabase](https://supabase.com) project.

1. Download the code and install the packages:

   ```bash
   git clone https://github.com/codekid-cyber1/VeriScale.git
   cd VeriScale
   npm install
   ```

2. In the Supabase SQL Editor, run [`supabase/schema.sql`](supabase/schema.sql). It creates the tables and the security rules.

3. Create a file named `.env.local`:

   ```env
   NEXT_PUBLIC_SUPABASE_URL=your_project_url
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
   ```

4. Start the app, then open http://localhost:3000:

   ```bash
   npm run dev
   ```

## Where things are

| Path | What it holds |
|---|---|
| `components/dashboard.tsx` | Sales, stock, profit and the portion calculations |
| `app/login`, `app/signup` | Account pages |
| `libs/supabase.ts` | Database connection |
| `supabase/schema.sql` | Tables and Row Level Security rules |
| `types/index.ts` | Shared TypeScript types |

## Still to come

The sidebar links for orders, customers, suppliers and reports open a "Coming Soon" page for now.

## Author

Built by [Abdulmujeeb Awodi](https://codekid-dev.vercel.app), a front-end developer with a finance background.
