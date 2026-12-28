# Image Archive

Restart the server after installing, then reload Loreweaver. Open **Extensions → Image Archive** to choose triggers and sources. Import, creation, opening, and editing are enabled by default. Use **Scan all characters** to process an existing library. External media must be allowed globally or for the individual character. Each download contacts the image host from the Loreweaver server.

**More → Archive Images** shows the current card's sources, errors and available copies. Use **Archive missing** to restore intentionally removed copies, **Retry failed** for unavailable hosts, or **Redownload** to check a single link. A changed image keeps the previous file until you remove it. Clearing an archive allows the next automatic scan to refill it.

**More → Show Gallery** mixes archived images with files from the configured character folder. The source selector distinguishes card fields, new manual gallery uploads and older or unclassified gallery files. Archived items use the same viewer as ordinary gallery images. Removing an archived file affects all matching links on that character. Other characters keep their copies.

## Sharing and backup

- Standard exports and the editor retain the original URLs. The archive substitutes local paths in rendered Creator's Notes and greetings. Chat history is never scanned.
- **Portable ZIP** includes a character PNG, available referenced files and an images.json URL map. It is a backup package, not a directly importable ZIP. Missing remote files are omitted.
- **Embedded PNG** creates a separate card with data URLs. All referenced images must be available, and the combined image payload before encoding must be at most 12 MiB counting repeated occurrences. Reader support for data URLs varies. Review links for sensitive query parameters before sharing.
- Back up the image-archive directory in your user data folder along with your cards. Its index.json tracks associations by avatar filename. Files are stored once by content hash. Retaining a deleted card's archive allows a card with the same filename to see the retained files.

## Supported sources

Scans inline Markdown images, HTML img src and srcset attributes, and CSS url() references in saved card fields including embedded lorebooks. Dynamic links constructed at runtime, separate world info files and authenticated hosts are outside the scanner. Downloads accept standard HTTP(S) ports, public network addresses and PNG, JPEG, GIF, WebP or AVIF files up to 32 MiB each. Originals are stored without recompression.

Run the isolated tests from the project root with `node --test tests/image-archive.mjs`.
