// Writing Japanese, Chinese or Korean, Enter accepts the word the input method suggests; the arrows, Tab and Escape choose
// among the words or drop them. Those presses belong to the input method, never to the box being typed in: none of them
// reaches the app, so a name isn't taken half-typed. The browser marks them with key code 229. (isComposing isn't asked:
// a phone's own Enter, pressed with a word still underlined, has it too, and means "done".) Notes' editors look after
// this themselves.
const CHOOSING = /^(Enter|Escape|Tab|Arrow(Up|Down|Left|Right))$/;
addEventListener("keydown", (e) => { if (e.keyCode === 229 && CHOOSING.test(e.key) && e.target?.matches?.("input, textarea")) e.stopImmediatePropagation(); }, true);
