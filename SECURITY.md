# Security and privacy

Ghostbeat handles body signals, so it is built to be private by design.

## What protects people's recordings
- **No uploads.** The web app reads files with the browser's own file reader and analyses them in a Web Worker inside the tab. No code in the app sends data anywhere.
- **Network locked.** The host sends a Content Security Policy header (`web/_headers`) that only allows scripts and requests from the site itself, so even an injected script couldn't send a recording away. The page also carries a small meta policy that blocks plugins, base tag tricks and form posts. Inside Claude's private preview, the preview's own policy blocks requests to other servers.
- **Nothing third party.** System fonts only. No external scripts, fonts or images.
- **No tracking.** No cookies, analytics, ads, accounts or local storage of recordings.
- **Safe parsing.** The EDF reader checks every header field (version, channel count, sizes, numbers) before reading data, caps channel count and record size, uses the part of a truncated file that exists, and turns anything odd into a plain message instead of a crash.
- **Text, never markup.** Channel names and other values from files are escaped before they appear on the page.
- **Fail safe.** Files over 2 GB or not ending in .edf are refused before reading. A Stop button and a 2 minute watchdog end a stuck analysis. Errors in one channel never stop the rest.

## Known gaps before a public launch
- Deploy on a host that reads `web/_headers` (Netlify or Cloudflare Pages), or copy those headers into the host's settings. Check them with a header scanner after deploying.
- Practice data and demo figures are bundled with the site. They contain no real person's data.
- If a paid cloud workspace is ever added, it needs: encryption in transit and at rest, Australian hosting, automatic deletion, an access log, a privacy policy, and a check of TGA and privacy law obligations before launch.

## Reporting a problem
Contact Kaustav Sharma. Please don't post security problems in public issues.
