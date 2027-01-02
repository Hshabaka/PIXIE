// PIXIE ui/app/static-icons: the icons the shell paints once into their slots.
// The header no longer carries a user button, so the provider dots that used
// to sit beside it are gone with it; connection state lives in Settings.
export function paintStaticIcons({ el, createIcon }) {
  el['device-name-edit']?.replaceChildren(createIcon('edit'));
  el['close-settings']?.replaceChildren(createIcon('close'));
  el['nav-toggle-slot']?.replaceChildren(createIcon('menu', { className: 'icon-button-icon' }));
  el['folder-icon-slot']?.replaceChildren(createIcon('chevron', { className: 'icon-button-icon' }));
  el['home-input-plus-slot']?.replaceChildren(createIcon('plus'));
}
