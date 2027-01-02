/** `text` without the characters of `chars` at its end, read once from the end, so a long run inside it costs nothing. */
export function trimTrailing(text: string, chars = "/"): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) {
    end--;
  }
  return text.slice(0, end);
}
