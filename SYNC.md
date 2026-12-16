# Sync your devices

Tap **Sync** at the top of Mito to send and receive changes. Connected devices also sync automatically. On a new device, **Sync** opens one-time setup. Start with the phone that already contains your records. Settings → Backup & import lets you export a copy before you begin.

1. In GitHub, create a **private** repository such as `mito-data` and select **Add a README**. Keep the repository separate from the one that publishes the app. Use its writable default branch. [Create a repository](https://github.com/new)
2. Create a **fine-grained personal access token**. Under **Repository access**, choose **Only select repositories** and select the data repository. Under **Repository permissions**, set **Contents** to **Read and write**. Leave other permissions at their defaults. Set an expiration you are comfortable renewing. [Create a token](https://github.com/settings/personal-access-tokens/new?name=Mito%20sync&contents=write)
3. In Mito, tap **Sync**, paste the token and select **Connect and merge records**. If the token can access one private repository, Mito shows its name for you to confirm. You can also enter the GitHub repository URL or `your-github-name/mito-data` directly. Wait for the **Last synced** time.
4. On each new device, tap **Sync** and connect to the same private repository. You can issue a separate token per device and revoke them individually. The first merge preserves unique records already on each device. For matching record IDs, the existing cloud copy takes precedence on first connection.

## What to expect

Edits sync shortly after you save. Other open devices check about every 20 seconds and when you return to the app. Offline changes stay queued on the device. Reopen the app with internet access to send them. **Sync now** checks immediately.

Your expenses, income, work entries, workplaces, shifts, categories and settings travel together. A completed shift and its payment each have one source record. Mito reconstructs their entries on each device. Independent edits to different records merge, and deletions travel to offline devices when they reconnect. If two devices edit the same record offline, the greater edit revision wins, with the writer ID breaking ties. A subsequent edit after syncing takes precedence.

GitHub stores the file `mito-sync-v1.json` and its commit history in your private data repository. Anyone you give access to that repository can read the records, including historical versions. Keep the data repository private. The access token is saved in this browser’s storage, outside your Mito backups and synced data. Use a browser profile and device you trust.

## Reconnect or recover

- **Expired token.** Choose **Disconnect this device**, create a new token and reconnect to the same repository. Your records and pending edits stay on the device. Revoke old tokens in GitHub. [Manage personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
- **New phone or browser.** Connect to the existing private repository. If the original device was offline, open it and wait for its last sync before clearing or replacing it.
- **Permission error.** Check the exact owner and repository, private visibility, token expiration and Contents permission. Sync requires write access to the default branch. GitHub rate limits can temporarily delay it.
- **Missing or damaged file.** Mito pauses if a previously synced file disappears or has an incompatible format. Restore a known-good version from the private repository’s history before syncing again.
- **Switching repositories.** After disconnecting, selecting another repository asks you to confirm copying the records on this device into it. To use an entirely separate ledger, start in a separate browser profile.
