/**
 * Reads a response body up to a size, as text.
 *
 * @param response - The response.
 * @param maxBytes - The most to read.
 * @returns The body, or null when it is larger.
 */
export async function boundedText(response: Response, maxBytes: number): Promise<string | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return '';
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    const isTooLarge = size > maxBytes;
    if (isTooLarge) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
