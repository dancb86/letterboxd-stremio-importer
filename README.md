# Letterboxd to Stremio Importer

Mark the films in your Letterboxd diary as watched in Stremio. This unofficial utility runs on your computer, matches titles and release years against Stremio's Cinemeta catalog, and lets you review the matches before applying them. [Cinemeta catalog](https://v3-cinemeta.strem.io/manifest.json)

## Run the importer

Extract the project ZIP into a folder. The importer runs with Node.js 22 or later and has zero npm dependencies. [Download Node.js](https://nodejs.org/en/download)

- **Windows.** Double-click `Start-Importer.cmd`. It uses a compatible Node.js installation on your system or an existing Codex-bundled runtime. It opens Chrome when available, otherwise it opens your default browser. If a browser does not open, use the local address printed in the terminal.
- **macOS or Linux.** From the extracted folder, run `node server.mjs` and open the local address printed in the terminal.

Keep the terminal open while using the importer. Press **Ctrl+C** or close the terminal to stop it.

## Import your diary

1. In Letterboxd's data settings, select **Export your data**. Extract `diary.csv` from the ZIP, select that CSV in the importer, and click **Load diary**. [Letterboxd data settings](https://letterboxd.com/settings/data/) · [Letterboxd export help](https://support.letterboxd.com/hc/en-us/articles/15179196880911-Can-I-get-a-copy-of-my-account-data)
2. Review the matches. For ambiguous results, open the candidate IMDb links. If a film has no match, **Search Google** looks up its title and `imdb`. Use **Enter IMDb ID** or **Correct IMDb ID** to set the right title ID, such as `tt1392170`. Rows without a match stay pending.
3. Select **Generate Stremio link**, then **Open Stremio** and approve the connection on Stremio's official site. Check that the importer shows the account you intend to update. [Stremio account linking](https://link.stremio.com/)
4. Click **Mark N movies** under **Mark as watched** to start the import. The button shows how many movies it will process. Each IMDb title is processed once per run, and films already marked as watched are skipped. Check the completion report, then refresh Stremio to see the watched badges.

## Data and account access

The importer listens only on your computer. It keeps the diary data and the Stremio session token in memory until you stop the process. Its automatic internet requests go to Stremio for account linking and library updates, and to Cinemeta for movie lookups. The IMDb and Google links open in your browser when you click them.

## Tests and publishing

Run `node --test` from the project folder. Tests use sample diary data and simulated service responses.

See the publishing guide for creating a GitHub repository and a first release. [Publishing guide](PUBLISHING.md)
