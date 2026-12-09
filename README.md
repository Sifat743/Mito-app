# Mito

Mito is an installable personal finance and shift tracker. It runs on GitHub Pages with no build step. Records stay available offline after the first online visit.

## Using the update

Existing installations keep the same manifest start URL and browser storage key. Open Mito at the same address in the same browser or installed app that holds your data. If the older interface is still open, close and reopen it after visiting online. In Settings, choose **Download backup** to save a JSON copy.

- **Net left** shows all received income less spending through today. Money left over, including a negative amount, carries through every month automatically. Browse months to see their spending and income while keeping today's net in view.
- **Quick entry** is at the top of Expenses. Enter `Print 20` for a $20 expense, `Print 20 i` for $20 of income, or `Print 20 h` for 20 hours. Both lowercase and uppercase shortcuts work. Use **Add expense** below the entries to choose a different date or enter the category yourself.
- Mito recognizes common items and uses your category choices for repeat purchases. For an unfamiliar item, leave it in **Other** or choose a category before saving. You can also type `Clothing: rain jacket 45` to specify a category.
- **Settings → Appearance** offers Forest, Ocean and Plum in light and dark. Each device remembers its own palette.
- **Hours** shows each week of the selected fortnight. Use Settings to set the first day of your recurring 14-day period and the alert limit. Manual work logs and confirmed calendar shifts both count.
- **Calendar** opens a new shift when you tap a date. Enter the workplace and times. Each shift is a separate entry, so the same day can hold several jobs. Open the optional pay settings for rates and estimated tax. An earlier finish time than start time means an overnight shift. Its hours belong to the start date. Paid time uses clock hours less breaks, with a minutes override for clock changes or payroll rounding.
- Choose **Confirm finished** to record hours. When your employer pays, choose **Confirm pay received** and enter the deposit date and actual take-home amount. A single deposit can cover multiple shifts at the same workplace. Use **Awaiting pay** to find them across months. Rates are saved with each shift. Expected after-tax pay uses your chosen percentage, and the income list uses the confirmed deposit.
- To connect phones, tablets and computers, open **Settings → Device sync** on the phone that already has your records. Use a dedicated private GitHub data repository and a fine-grained token with Contents access restricted to it. [Device sync setup](SYNC.md)

## Backups

JSON backups contain all finance records, shifts, workplaces, categories and preferences. Import merges by ID. Legacy JSON backups, old dated text expense lists, transaction CSV and Excel sheets named Expenses, Income or Work are supported. The Excel reader is bundled for offline use. [SheetJS license](vendor/SheetJS-LICENSE.txt)

## Run and verify

Serve the repository root with a static server, such as `python -m http.server 8000`, then open `http://localhost:8000`. On a phone, use the HTTPS Pages address and the browser’s install or Add to Home Screen option. Run `node --test` from this folder for the regression suite.

For Pages, publish the root of the branch you choose. Deploy the full app together, including the scripts, styles, icons and vendor directory. When releasing changes to shell files, bump the cache version in `sw.js`.
