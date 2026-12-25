# Cardfolio for Hearthstone

Export a synced HSReplay collection to readable JSON, Markdown, plain text or CSV. Cardfolio matches numeric IDs against the English HearthstoneJSON database in Firefox, including names, card text, stats and counts for each finish.

**Maintenance status — unmaintained.** This repository preserves version 1.0.1. No further releases are planned here. Forks are welcome. See the [MIT license](LICENSE) and [fork instructions](#maintain-a-fork).

![Cardfolio popup with the JSON export selected](docs/popup.png)

## Run the extension

Use desktop Firefox 142 or newer. The extension is plain JavaScript with no build or dependency installation step.

1. Download or clone this repository and extract it if needed.
2. Open `about:debugging#/runtime/this-firefox` and select **Load Temporary Add-on**.
3. Select [cardfolio/manifest.json](cardfolio/manifest.json). Firefox removes a temporary installation on restart.
4. Sign in to [My Collection on HSReplay](https://hsreplay.net/collection/mine/), select the right account and wait for your synced cards to load.
5. Open **Cardfolio for Hearthstone** in Firefox’s Extensions menu, choose formats and click **Download collection**.

The database button works on any tab. It checks the current English [card data](https://hearthstonejson.com/docs/cards.html) and replaces the local copy only after validating an update. Each export performs this check automatically. If a check fails, retry when the service is available.

## Export options

- **JSON** includes named fields for each card. Compact mode puts those field names in `columns` and saves one row per card in `cards`.
- **TXT**, **MD** and **CSV** can be selected together. Each selected format produces its own file.
- **Raw HSReplay JSON** includes the original response, which may contain account details. Keep it private.
- **Custom destination** lets you choose a Save As dialog for each file or an automatic subfolder in Firefox’s download folder. Switch it off to use Firefox’s usual download settings.

## Data and permissions

Cardfolio uses `activeTab` and `scripting` for an on-demand read of the signed-in collection page. It repeats the page's same-origin collection request. Version 1.0.1 discloses this request using Firefox's built-in data consent prompt. This covers the HSReplay account identifier, the collection URL and request data, including session cookies that Firefox attaches for HSReplay. See the [privacy policy](PRIVACY.md). It does not store cookies or upload a collection to an external service. The public card database request goes to `api.hearthstonejson.com` without credentials.

Firefox stores the card database in IndexedDB, export preferences in local extension storage, and recent job status in session storage. The downloads permission allows the extension to save files and reveal the first completed download. Avoid committing personal exports or session information.

## Run tests

Use Node.js 22.7 or later from the repository root.

```sh
node --test tests/*.test.mjs
```

The default tests run offline. To run the optional full database test, save [cards.json](https://api.hearthstonejson.com/v1/latest/enUS/cards.json) as `test-data/cards.json` or set `CARD_DB_PATH` to the file path. The database is excluded from this repository.

Before a release, check the disabled download button on an unrelated page, a database-only update, and an export from a synced account. Confirm repeated downloads keep earlier files and unknown IDs retain their copy counts. Test the save dialog and a nested downloads subfolder separately.

## Maintain a fork

The most likely integration changes are HSReplay’s collection request and the card database schema. [hsreplay.js](cardfolio/hsreplay.js) locates the request. [collection.js](cardfolio/collection.js) parses counts and matches IDs. [database.js](cardfolio/database.js) validates and caches updates. [formats.js](cardfolio/formats.js) and [destination.js](cardfolio/destination.js) handle output choices.

For an independent release, choose a distinct add-on name and unique [Firefox extension ID](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings) in the manifest. Update the visible branding and version. A fork does not grant access to the original Mozilla listing.

Package the extension with Python 3.9 or later from the repository root.

```sh
python3 package.py
```

The script puts an unsigned extension ZIP in `dist/` with the manifest and license at its root. Submit that ZIP for [Mozilla signing](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/) for permanent installation on standard Firefox.

## License and attribution

The [MIT license](LICENSE) covers the original Cardfolio code, graphics, tests and documentation. Keep its copyright and permission notices with copies and substantial portions of the software. Third-party card data and trademarks remain subject to their respective owners’ rights.

Cardfolio is an independent project unaffiliated with Blizzard Entertainment, HSReplay or HearthstoneJSON.
