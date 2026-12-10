/** Only one editor menu owns the overlay layer at a time. */
const eventName = 'scofendoc:editor-menu'
export function announceMenu(owner: object) {
  document.dispatchEvent(new CustomEvent(eventName, { detail: owner }))
}
export function listenForOtherMenus(owner: object, close: () => void) {
  const listener = (event: Event) => { if ((event as CustomEvent).detail !== owner) close() }
  document.addEventListener(eventName, listener)
  return () => document.removeEventListener(eventName, listener)
}
