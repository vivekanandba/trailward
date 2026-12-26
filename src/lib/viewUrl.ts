/**
 * Write the view into the address bar. Browsers limit how often a page may do
 * this: Safari and Firefox throw past the limit, Chrome ignores the call with
 * only a console warning. False means the URL did not change, so the caller
 * can try again (spec 05); a throw here would take the whole app down.
 */
export function writeUrl(url: string, mode: "push" | "replace", state: unknown): boolean {
  try {
    history[`${mode}State`](state, "", url);
  } catch {
    return false;
  }
  return location.href === new URL(url, location.href).href;
}
