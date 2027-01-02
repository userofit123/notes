// The pane an element scrolls in (null: the page), for an IntersectionObserver that looks ahead: its margin counts only
// from the pane itself.
export function scrollPane(el) {
  let p = el.parentElement;
  while (p && !/auto|scroll/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
  return p;
}
