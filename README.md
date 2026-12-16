# Mito

Mito is an installable personal finance and shift tracker. It runs on GitHub Pages with no build step. Records stay available offline after the first online visit.

## Using the update

Existing installations keep the same manifest start URL and browser storage key. Open Mito at the same address in the same browser or installed app that holds your data. If the older interface is still open, close and reopen it after visiting online. In Settings, choose **Download backup** to save a JSON copy.

- **Home** opens with expenses, received income, hours worked and net left for the same period. Net left equals the income shown minus the expenses shown. Choose **This month** for month-to-date totals, **Last month** for the previous calendar month, or **All time** for the running balance through today, including previous months automatically. Tap Expenses, Income or Hours worked to see the entries behind the total.
- **Upcoming shifts** on Home lists each scheduled shift in date and start-time order, including a shift in progress. Scroll for later shifts, tap one to manage it, or use **Add shift** to schedule more work. Once a shift ends, **Confirm hours for past shifts** lets you review it and record the hours you worked.
- **Quick entry** is on Home and at the top of Expenses. Enter `Print 20` for a $20 expense, `Print 20 income` or `Print 20 i` for $20 of income, and `Print 20 work` or `Print 20 h` for 20 hours. Uppercase also works. You can choose Income or Hours from the type menu and omit the suffix. Use **Add expense** below the expense list for a different date or category.
- To schedule a shift in **Quick entry**, type `S LMH 6 230 14 Aug` or `Shift LMH 6 - 2:30 14/08/26`. Check the preview and tap **Save**. The first example means 6 am to 2:30 pm on 14 August this year. Use pm or 24-hour time for an afternoon start. Mito adds a 30-minute unpaid break for shifts longer than six hours. To specify the break in minutes, put it before the date, as in `S LMH 6am to 1430pm 30 14 August 26`. Use `0` for no break. Repeating the same workplace, date and times opens the existing shift through **View shift**.
- Mito recognizes common items and uses your category choices for repeat purchases. For an unfamiliar item, leave it in **Other** or choose a category before saving. You can also type `Clothing: rain jacket 45` to specify a category.
- **Settings → Appearance** offers Forest, Ocean and Plum in light and dark. Each device remembers its own palette.
- **Hours** shows each week of the selected fortnight. Use Settings to set the first day of your recurring 14-day period and the alert limit. Manual work logs and confirmed calendar shifts both count.
- **Calendar** shows all shifts for the date you tap. Double-tap a date to add a shift, or press and hold a date and drag across the days you want. Each day gets its own shift. **All shifts** opens a scrollable list from earliest to latest, grouped by date across months and years. Tap a shift for its details.
- **Shift overlap** warns you before you add, move, copy or restore a shift that clashes with another job or a shift at the same workplace. Choose **Go back** to adjust the times or confirm to keep both. For multiple dates, review all conflicts before saving the group. Mito checks the full time from start to finish, including overnight shifts. Cancelled shifts and back-to-back shifts are fine.
- To repeat a shift, open it and tap **Copy to other dates**, or go to **Add shift → Completed shifts**. Choose one destination date, tap several under **Choose multiple dates**, or tap **Select a date range** and pick its first and last days. Mito saves each date as a separate scheduled shift. Copies reuse the workplace, times and break. Each new shift has its own hours confirmation and payment.
- Under **Break and pay options**, enter the hourly rate and leave **Remember this rate for matching shifts** selected to reuse it. Mito matches the workplace, start and finish times, day and Standard/Casual rate type. For a one-off rate, clear the remember option. A batch can use different rates on different dates. A rate you type over the suggestions applies to all selected dates.
- Mito recognises [South Australian statewide public holidays](https://www.safework.sa.gov.au/resources/public-holidays) from 2024, including Christmas Eve and New Year's Eve from 7 pm. It uses a saved holiday rate for the same workplace and rate type when the hours match or there's only one clear rate. Otherwise it uses the workplace default. For shifts covering part of a holiday, Mito estimates the split by clock time and spreads breaks proportionally. Use **Break and pay options** to override the holiday or rate for exceptions.
- Tap outside a shift sheet to dismiss it. **Cancel shift** and **Restore shift** offer **Undo**. To delete a cancelled entry, open it and choose **Remove cancelled shift**, then confirm in Mito.
- An overnight shift appears on each day it covers and once in **All shifts**, under its start date. Its hours belong to the start date.
- Choose **Confirm finished** to record hours. When your employer pays, choose **Confirm pay received** and enter the deposit date and actual take-home amount. A single deposit can cover multiple shifts at the same workplace. Use **Awaiting pay** to find them across months. Rates are saved with each shift. Expected after-tax pay uses your chosen percentage, and the income list uses the confirmed deposit.
- Tap **Sync** at the top to send and receive changes immediately. For one-time setup on each device, start with the phone that already has your records. Use a dedicated private GitHub data repository and a fine-grained token with Contents access restricted to it. Connected devices also sync in the background. [Device sync setup](SYNC.md)

## Backups

JSON backups contain all finance records, shifts, workplaces, categories and preferences. Import merges by ID. Legacy JSON backups, old dated text expense lists, transaction CSV and Excel sheets named Expenses, Income or Work are supported. The Excel reader is bundled for offline use. [SheetJS license](vendor/SheetJS-LICENSE.txt)

## Run and verify

Serve the repository root with a static server, such as `python -m http.server 8000`, then open `http://localhost:8000`. On a phone, use the HTTPS Pages address and the browser’s install or Add to Home Screen option. Run `node --test` from this folder for the regression suite.

For Pages, publish the root of the branch you choose. Deploy the full app together, including the scripts, styles, icons and vendor directory. When releasing changes to shell files, bump the cache version in `sw.js`.
