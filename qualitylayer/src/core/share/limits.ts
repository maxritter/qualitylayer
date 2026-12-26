// What one shared page may weigh, on the way out and on the way in. Every number is checked on bytes
// as they arrive, never on what a page says about itself.

/** The whole page with its data block. ShipStatic takes 20 MB a file; this stays clearly below. */
export const SHARE_PAGE_MAX_BYTES = 19_000_000
/** The data block, still packed. */
export const SHARE_PACKED_MAX_BYTES = 12 * 1024 * 1024
/** The data block, unpacked: counted while it unpacks. */
export const SHARE_UNPACKED_MAX_BYTES = 40 * 1024 * 1024
export const SHARE_FILES_MAX = 1000
export const SHARE_COMMENTS_MAX = 100
export const SHARE_COMMENT_MAX = 8000
export const SHARE_TITLE_MAX = 120
export const SHARE_PURPOSE_MAX = 600
/** How many earlier versions a page remembers, so a later one is recognised as newer. */
export const SHARE_ANCESTORS_MAX = 50
/** Reading a link, from the first request to the last byte. */
export const SHARE_READ_MS = 30_000
/** Making a link: the upload of a large page on a slow line. */
export const SHARE_SEND_MS = 120_000
/** ShipStatic's own rule for a password. */
export const SHARE_PASSWORD_MIN = 6
export const SHARE_PASSWORD_MAX = 128
