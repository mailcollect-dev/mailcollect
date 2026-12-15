import { v as vue_exports } from '../virtual/entry.mjs';

/**
* Injects a pair of focus guards at the edges of the whole DOM tree
* to ensure `focusin` & `focusout` events can be caught consistently.
*/
function useFocusGuards() {
	(0, vue_exports.watchEffect)((cleanupFn) => {});
}

export { useFocusGuards as u };
//# sourceMappingURL=useFocusGuards-BhRMyKs2.mjs.map
