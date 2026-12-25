// Native clicks handle mouse/keyboard. initTouchControls forwards touch/pen
// releases as clicks during pointerup capture and consumes the later native
// click. Never also activate a device from pointerup.
export function bindDevicePress(root, { getButton, onTap, onHold }) {
  let press = null, blockedButton = null;
  function cancelPress() {
    if (!press) return;
    blockedButton = press.button;
    clearTimeout(press.timer);
    press.button.classList.remove('pressing');
  }

  root.addEventListener('pointerdown', event => {
    const button = getButton(event);
    if (!button || button.disabled || event.button !== 0) return;
    event.stopPropagation();
    if (press || !event.isPrimary) return;
    blockedButton = null;
    const { pointerId, clientX, clientY } = event;
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    button.classList.add('pressing');
    press = { button, timer: setTimeout(() => {
      cancelPress();
      if (button.isConnected && !button.disabled && !button.closest('[inert]') && button.checkVisibility?.() !== false) onHold(button);
    }, 500) };

    // The card may cover the original target before release. Listen only for
    // this gesture, even if the button is removed or the pointer leaves it.
    const finish = () => {
      controller.abort();
      clearTimeout(press.timer);
      button.classList.remove('pressing');
      press = null;
    };
    const abort = () => { cancelPress(); finish(); };
    window.addEventListener('pointerdown', cancelPress, options);
    window.addEventListener('pointermove', e => {
      if (e.pointerId === pointerId && Math.hypot(e.clientX - clientX, e.clientY - clientY) > 8) cancelPress();
    }, options);
    window.addEventListener('pointerup', e => { if (e.pointerId === pointerId) finish(); }, options);
    window.addEventListener('pointercancel', e => { if (e.pointerId === pointerId) abort(); }, options);
    // Losing capture does not end the pointer sequence. Keep the release
    // blocked until pointerup, including the forwarded touch click.
    window.addEventListener('lostpointercapture', e => { if (e.pointerId === pointerId) cancelPress(); }, options);
    window.addEventListener('blur', abort, { signal: controller.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) abort(); }, options);
  });

  root.addEventListener('click', event => {
    const button = getButton(event);
    if (!button || button.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    // A held touch can still receive the forwarded click before finish().
    // A held mouse receives it afterwards. Keyboard clicks stay independent.
    if (button === blockedButton && (press || event.detail !== 0)) return;
    onTap(button);
  });
  return cancelPress;
}
