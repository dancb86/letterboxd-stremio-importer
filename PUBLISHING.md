# Publish on GitHub

## Create the repository

1. On GitHub, create a repository named `letterboxd-stremio-importer`. Choose **Public** to share downloads with anyone, or **Private** to restrict access. Keep the GitHub-generated README, `.gitignore`, and license options disabled so the first push can create the repository contents. [GitHub repository creation guide](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository)
2. Use this description if you like.

   > Local Node.js utility that marks films from a Letterboxd diary as watched in Stremio.

3. Open a terminal in the extracted project folder. It should contain `README.md`, `PUBLISHING.md`, `package.json`, `.gitignore`, `Start-Importer.cmd`, `server.mjs`, `diary.mjs`, `stremio.mjs`, `index.html`, `app.js`, `style.css`, and the tests. Keep exports, credentials, and personal account data outside this folder.

The project owner can choose a license and add a `LICENSE` file. [GitHub licensing guide](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)

## Push the files

Use Git 2.28 or later and Node.js 22 or later, both available on your `PATH`. Run the tests and review the files staged for publication.

```sh
node --test
git init -b main
git add .
git diff --cached --name-only
```

After confirming that the list contains only project files, run the following commands. Replace `YOUR_USERNAME` with your GitHub username or organization name. Use the remote URL GitHub shows for your repository if you chose a different name. [GitHub command-line guide](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github)

```sh
git commit -m "Initial release"
git remote add origin https://github.com/YOUR_USERNAME/letterboxd-stremio-importer.git
git push -u origin main
```

Sign in to GitHub if Git prompts you on the first push.

## Publish the first release

1. From the repository's **Releases** page, select **Draft a new release**.
2. Create the tag `v1.0.0` and target the `main` branch. Confirm that it points to the commit you want to publish.
3. Enter `Letterboxd to Stremio Importer v1.0.0` as the title and add the release notes below. Select **Publish release**. [GitHub release guide](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
4. Download **Source code (zip)** from the release, extract it, and check that `Start-Importer.cmd` and `README.md` are present. GitHub generates this ZIP from the tagged commit, so you can leave the asset upload empty. [GitHub release archives](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)

### Release notes to paste

```markdown
First release of Letterboxd to Stremio Importer.

- Import the `diary.csv` from a Letterboxd account export.
- Review title and year matches, then resolve uncertain entries with an IMDb ID.
- Link your Stremio account and mark the matched films as watched. Films already marked as watched are skipped.

Download **Source code (zip)** under Assets and extract it. With Node.js 22 or later, open `Start-Importer.cmd` on Windows or run `node server.mjs` and open the printed local address. See `README.md` for the full import steps.
```
