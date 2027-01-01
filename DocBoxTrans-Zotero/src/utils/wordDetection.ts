/** Match a single lexical item after the reader has repaired PDF line breaks. */
export function selectedWord(text: string): string | undefined {
  const word = text.trim().normalize("NFC")
    .replace(/^[“‘"'«([{（【《]+|[”’"'»)\]}）】》.,;:!?。，；：！？…]+$/gu, "")
    .replace(/[‐‑]/gu, "-").replace(/’/gu, "'");
  if (!/[\p{Script=Latin}\p{Script=Greek}]/u.test(word)) return;
  if (!/^[\p{Script=Latin}\p{Script=Greek}0-9]+(?:[-'][\p{Script=Latin}\p{Script=Greek}0-9]+)*$/u.test(word)) return;
  return word;
}
