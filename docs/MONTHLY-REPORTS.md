# Monthly reports

## LMeve comparison

The original [wallet importer](https://github.com/roxlukas/lmeve/blob/f839ae856b9aaeeb6774323bb51001aff965bd2e/bin/Wallet.php) reads balances, the journal and market transactions separately. The [wallet report](https://github.com/roxlukas/lmeve/blob/f839ae856b9aaeeb6774323bb51001aff965bd2e/include/wallet.php) groups by account and month. It converts job hours to points and values those points for wages. The original uses job start time for wages.

Here the report month runs from midnight UTC on day one up to, but excluding, midnight UTC on the first day of the next month. The selected month follows the signed-in account across Wallet, Income, Manufacturing and Market. Current balances and open orders remain current. The current month advances automatically unless the user selected a past period.

## Wallet

The scheduled Wallets process reads all seven balances, journal pages and [market transaction cursors](https://developers.eveonline.com/docs/services/esi/pagination/from-id/). Journal entries and trades are separate. The journal is the source of cash flow. Adding trades again would count some movements twice. Internal transfers can increase both gross flows across divisions. They are not industry income.

The worker commits all divisions together. Journal rows are unique by corporation, division and reference. Market rows are unique by corporation and transaction ID. Repeated syncs update those keys. Keep history in MySQL after EVE stops returning old rows. The first saved journal date is an indication of coverage. It cannot establish that all earlier trades or all days since then were imported.

## Income and work

- A delivered manufacturing or reaction job creates a lot. Quantity is successful runs times recipe output, falling back to runs when successful runs are absent.
- A later corporation market sale consumes the oldest eligible lots of its type up to the number of units sold. A sale split across jobs appears as several allocations. Buys, personal records, unfilled orders, journal credits and excess sale quantities produce no recognized industry revenue.
- **Matched sales** uses actual sale quantities and unit prices in the sale month. **Estimated profit** subtracts allocated installation fees and standard materials at reference prices. Missing costs suppress the estimate. Production bonuses, broker fees, sales tax, actual input purchases and blueprint or facility efficiency are outside that estimate.
- **Projected unsold value** defaults to the reference value of that month's deliveries still unmatched at the end of that month. The carry-forward switch includes earlier unmatched lots. A later sale leaves the earlier month's projection intact. Unmatched output is not verified inventory. Stock, gifts, internal use and missing sales can all look identical. EVE gives no job ID on a trade, so a resale of the same type may match incorrectly.
- The first available price, recipe and rate are retained per job. Existing jobs were valued at rollout using available reference data, not historical day-of-delivery market quotes. Late imports can change past reports. The reports are not an immutable accounting close.
- Monthly work uses the delivery date and includes research, copying and other delivered industry jobs. Pilot rankings use job duration. Parallel jobs accumulate independently. Estimates use the site's configured ISK per job hour plus the weekend multiplier for Saturday or Sunday starts in UTC. No shift window or holiday calendar is defined. Estimates are before thresholds and deductions. No payout, transfer or paid status is generated.

## Checks

Run `php tests/finance.php` for the FIFO, valuation, bonus, month-boundary and cursor fixtures. For a deployment, confirm the worker's database has the schema from `server/schema/lmeve-schema.sql`, run the wallet and industry syncs, and compare totals by month with MySQL. The updated web endpoints and worker must be deployed together.
