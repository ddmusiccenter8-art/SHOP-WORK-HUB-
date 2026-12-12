# Methmi Work Hub

Sales, stock, branch settlement and profit tracking for Methmi Mobile. React + TypeScript + Vite, with Firebase Auth and Firestore.

## Run and publish

    npm install
    npm run dev         # local preview (uses the live Firestore data once you sign in)
    npm run typecheck   # TypeScript check
    npm run build       # builds dist/ and refreshes index.html + assets/ in the root

`push.bat` builds and pushes to `main`. GitHub Pages then publishes the site.
Uploading code never changes Firestore data: the app only writes when someone saves something in it.

## How profit is counted

| Sale | Our profit |
| --- | --- |
| Main shop, our phone | price - cost - staff fee |
| Dialog Lesi Pay phone (supplied by Dialog) | 7% of MRP - staff fee |
| Our own phone sold on Lesi Pay | price - 4% of price (Dialog keeps it) - cost. Dialog pays price - down payment - 4% within 14 days |
| Partner shop, our phone | price - cost - partner commission |
| Partner shop, Lesi Pay phone | 7% of MRP - partner commission |
| Partner shop, its own phone | our fee (% of MRP) |
| Own branch | same as the main shop, no commission |

A sale with no cost price is listed as "No cost price" and adds no profit until the cost is entered.
The rules are in `src/utils/profit.ts` and `calculateBranchLoanFinancials` in `src/utils/index.ts`.
Percentages are saved on each sale, so changing a rate does not change old bills.

## Where things are

- `src/services/liveData.ts`: one shared listener per Firestore collection
- `src/services/financeCompanies.ts`: finance companies and the commission each pays
- `src/i18n/`: English text is the key; Sinhala is `si.ts`, Tamil is `ta.ts`
- `src/services/backup.ts`: full JSON backup, also saved before any bulk delete
