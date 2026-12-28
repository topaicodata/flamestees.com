# B I S Nepal / Operations — heritage theme release (1.2.0)

A vanilla JavaScript, Node.js/Express and MongoDB garment operations MVP, built from the original B I S Nepal website. See the two BIS master project blueprints for the commercial roadmap. The public site and private Operations portal retain all v1.1.0 functions, with the original Flames Tees orange-and-charcoal visual theme adapted to B I S Nepal. See docs/THEME-RELEASE.md for the design and test details.

## 1. Run a complete local demo first (Windows / VS Code)

1. Extract the ZIP and open the `BIS-Nepal` folder containing `package.json` in VS Code.
2. Use Node.js 22.12 or newer (below 27). In the terminal:

```powershell
npm ci
npm test
npm run demo
```

3. Visit **http://127.0.0.1:3000/operations** and copy the disposable **demo owner key** printed in the terminal. The other printed key signs in as production staff. The public website is at http://127.0.0.1:3000; the inquiry-only desk is at /admin.

The demo uses fictitious in-memory records, random temporary credentials and a loopback-only listener; data and sessions reset on restart. It will not connect to a real database, and public inquiry submissions remain disabled. Do not use real customer information. No paid infrastructure or Atlas credentials are required to explore this mode. If the port conflicts with another project, set `$env:DEMO_PORT="3001"` in PowerShell before `npm run demo`.

## 2. What to try first

1. **Customers / Products:** create a customer and an operational SKU (size/colour variants have their own SKU, default selling price and finished-stock record). They are separate from public catalogue products; optional public product IDs help link an inquiry to a quote.
2. **Orders:** create a quotation with several SKU lines; choose retail, wholesale or bulk made-to-order and set a due date. Edit and confirm it. The server computes prices in integer paise (NPR).
3. **Production:** create a job for a SKU, choose in-house or outsourced, set a deadline and link one or multiple confirmed order lines. Use stock-only jobs when needed. In-house stages: planned → cutting → stitching → finishing → quality control. Outsourced: planned → outsourced → quality control. Record accepted/rejected/rework; rework must be zero to complete. Completion receives accepted units into finished goods exactly once.
4. **Inventory:** add raw materials, record receipts/adjustments, issue raw materials from a job. Raw materials support quantities with up to 3 decimal places in the selected unit; finished goods use whole units. Stock cannot become negative. Stock receipts may reference a supplier.
5. **Deliver:** dispatch finished stock to an order in one or more shipments. Unfinished allocated production must finish or be cancelled before dispatching those units. Ready stock can be sold directly. The system does not auto-reserve stock; availability is validated when a delivery is recorded.
6. **Finance:** record advances or final payments (cannot exceed balance) and record expenses linked to an order, job or overhead. Reports show values, receipts, balances, recorded costs, and indicative contribution. This is not accounting profit, a tax system or a payment gateway.
7. **Roles:** sign out and try the production staff key. Staff may view operational SKU/job/stock data, advance job stages, issue material and record QC; owner permission is required for quotations, customers, finance, stock adjustments, creating/cancelling jobs and inquiry management.

## 3. Persistent isolated MongoDB demo (optional)

For a clean persistent demo, copy `.env.example` to `.env` and configure a dedicated Atlas user restricted to the existing **bis_nepal_demo** database, not the HimalayaTrail database. Set the exact matching local origin/port. Keep `OPERATIONS_DEMO=0`. Generate three independent strong secrets as applicable (use independent output each time):

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set ADMIN_KEY (owner), SESSION_SECRET (64 hex chars) and optional STAFF_KEY (production role). Do not share credentials, add them to source control, or reuse any existing service keys. Atlas network access should be limited to authorized IPs/services; follow your existing restricted Atlas workflow. The application validates database names and refuses live mode without production HTTPS and secrets.

```dotenv
NODE_ENV=development
APP_MODE=demo
PORT=3001
PUBLIC_ORIGIN=http://localhost:3001
TRUST_PROXY=0
OPERATIONS_DEMO=0
MONGO_URI=mongodb+srv://USERNAME:ENCODED_PASSWORD@CLUSTER.mongodb.net/bis_nepal_demo?retryWrites=true&w=majority
ADMIN_KEY=
STAFF_KEY=
SESSION_SECRET=
```

Run `npm run seed` for the public catalogue, and **before visiting Operations**, run `npm run seed:operations` to insert fictitious operations data if the workspace does not already exist. The seed scripts never overwrite existing records. Then run `npm start` and visit the configured origin + /operations. Without seeding, the operations workspace is empty. Do not seed production.

Website inquiry storage is enabled only when the configured database is available. The original admin desk at /admin continues to display, filter and update inquiries. For clothing inquiries choose **Prepare quotation** to open Operations, create/select a customer and manually confirm the SKU, quantities and quotation prices. The quote stores a unique linked inquiry reference. This live DB path requires a real MongoDB connection and was not exercised in the isolated test environment.

## 4. Structure

- `frontend/`: original public website plus `operations.html`, `css/operations.css`, `js/operations.js`; original /admin desk links to Operations.
- `app.js`, `app/`, `middleware/`, `routes/`, `services/`: original Express, MongoDB connection and security architecture.
- `operations/engine.js`: domain rules, integer paise amounts, inventory movements, roles and reports.
- `operations/repository.js`, `models/operationsWorkspace.js`: bounded, single-business state with MongoDB compare-and-swap updates; local memory alternative for explicit dummy demo.
- `operations/routes.js`: authenticated endpoints reusing admin CSRF and session.
- `operations/demoData.js`, `scripts/startDemo.js`, `scripts/seedOperations.js`: local and isolated demo initialization.
- `tests/`: automated unit/domain and HTTP integration tests.
- `docs/DELIVERY.md`: scope and verification evidence; `docs/API.md`: action reference.
- `docs/BASELINE-README.md` and `docs/BASELINE-DELIVERY.md`: historical v1 website documentation (not current instructions).

## 5. Deployment and safety

The included optional Render blueprint is for the original web service. Use a new private Git repository/branch and a separate restricted Atlas demo DB; never overwrite a live site or data. No deployment, DNS/account change, live database write or paid purchase was performed. Deploy only after explicit approval. Use HTTPS with NODE_ENV=production, a verified exact PUBLIC_ORIGIN and TRUST_PROXY=1 when a single trusted Render proxy is used; keep OPERATIONS_DEMO=0. Configure secrets only in the hosting dashboard. Do not use APP_MODE=live until operational/privacy/legal approval, a verified production DB, backup/restore tests and real workflow testing.

## 6. Honest limits

This is a first-release single-business MVP, not production-ready multi-tenant SaaS. The in-memory demo is ephemeral. MongoDB uses an atomic, bounded workspace document (7 MB state limit) rather than a scalable relational accounting ledger. Separate role credentials are owner/production keys, not individual staff identities. Advanced permissions, purchase orders, material requirements/BOM, automatic stock reservations/valuation, individual employee accounts, returns/refunds, invoicing/tax compliance, audit retention, exports/backups, multi-tenancy and installable/offline PWA are deferred. Job costs are recorded manually; indicative contribution allocates recorded job expenses by planned units and excludes unrecorded overhead, stock valuation and taxes. The public product catalogue remains distinct from the internal SKU catalogue.

No payment processor, live inventory sync, commercial launch or email system is included. See the test and release notes before using actual business data.

## Optional browser smoke test

`npm test` uses built-in Node.js testing and needs no extra dependencies. To run the separate browser smoke test on a development machine, use an existing Playwright install or install the optional test tooling locally (`npm install --no-save --package-lock=false playwright`, then `npx playwright install chromium`). Run `npm run test:browser`. You can set PLAYWRIGHT_MODULE and CHROMIUM_PATH for an existing test environment. The test launches its own loopback dummy demo, exercises the UI and exits; it never uses your Atlas configuration. The optional browser test tooling is not part of the deployed application's dependencies.

## Heritage theme visual regression
See docs/THEME-RELEASE.md for the design changes and verification. The original public site functionality remains unchanged. After installing the optional browser test tooling described above, also run `npm run test:storefront` to exercise catalog search, gallery, inquiry bag, mobile navigation and read-only contact handoff in isolation.
