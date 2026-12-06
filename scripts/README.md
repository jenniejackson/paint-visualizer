# scripts

## `build-behr-catalog.mjs`

Builds `public/data/behr-colors.json`, the list of Behr paint colors the app uses.

```sh
npm run build:catalog                                          # default source
node scripts/build-behr-catalog.mjs --input my-behr-index.json # a file you saved yourself
```

**Where the colors come from.** Every color is from Behr's own public color index
(`https://www.behr.com/colors/color-detail/query-index.json`): code, name, hex, LRV, color family and
whether it's retired. behr.com blocks automated downloads from servers, so the default source is
the snapshot of that index published in the MIT-licensed
[coryking/colormapper](https://github.com/coryking/colormapper) project (retrieved from Behr on
2026-08-29), pinned to one commit and a SHA-256 hash so it can't change silently.

To refresh it straight from Behr: open the index URL above in your browser, save the page as a
`.json` file, and run the script with `--input`. It accepts both Behr's raw format and
colormapper's.

**Checks.** The script never fills in missing data: a color without a code, name or valid hex stops
the build. Behr publishes LRV separately from the hex, and LRV is the color's relative luminance, so
the script recomputes luminance from each hex and refuses to write the file if more than 1% disagree
by over 6 points. For the current data every color agrees (average gap 0.4). If a color ever has no
LRV, the script stores an estimate from the hex and marks it `lrvEst`; the app shows it as "est."

**What's in it.** 5,178 colors: 2,629 current and 2,549 retired (no longer on Behr's chip display,
but often still mixable in store). Behr files its Marquee line under a "Marquee" family; the script
keeps that as `collection` and assigns a hue family from the color. The JSON format is documented at
the top of `src/catalog/catalog.ts` if you ever want to supply the data yourself.
