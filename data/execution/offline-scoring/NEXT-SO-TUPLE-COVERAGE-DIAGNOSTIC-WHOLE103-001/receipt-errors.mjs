// For genuinely new sources only; never imported by the frozen source46 grader.
export function errorsFromReceipt(document) {
  return document?.errors !== undefined ? document.errors : document?.delivery?.errors;
}
