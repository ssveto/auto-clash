/**
 * Vetting for CONTENT_FORMAT.md §2 track ids/paths. The value is spliced into a
 * `content/<path>/...` fetch URL, so untrusted sources — the `?track=` URL parameter and manifest
 * `path` fields — must be validated before use, or a crafted value could traverse the origin.
 *
 * A safe path is one or more `/`-separated segments of `[A-Za-z0-9._-]`, with no empty segment, no
 * dot-prefixed segment (which blocks `.`, `..`, and dotfiles), and no leading `/`.
 */
export function isSafeContentPath(value: string): boolean {
  if (value === "" || value.startsWith("/")) {
    return false;
  }
  return value
    .split("/")
    .every(
      (segment) =>
        segment !== "" && !segment.startsWith(".") && /^[A-Za-z0-9._-]+$/.test(segment)
    );
}
