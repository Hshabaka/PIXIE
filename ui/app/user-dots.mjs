// PIXIE ui/app/user-dots: the small chrome the shell paints once: the provider dots beside the user icon, and the two static icons.
// Extracted from app.mjs. The slot, the icon factory and the providers
// are passed in, so the drawing rules have one home.
export function buildUserDots({ slot, createIcon, providers = ['microsoft', 'dropbox'] }) {
  const dots = {};
  const row = document.createElement('span');
  row.className = 'user-dots';
  for (const provider of providers) {
    const dot = document.createElement('span');
    dot.className = 'user-dot';
    dot.dataset.provider = provider;
    dot.dataset.on = 'false';
    dots[provider] = dot;
    row.append(dot);
  }
  slot?.replaceChildren(createIcon('user', { className: 'user-icon' }), row);
  return dots;
}

// The two static icons the shell paints once, beside the provider dots.
export function paintStaticIcons({ el, createIcon }) {
  el['device-name-edit']?.replaceChildren(createIcon('edit'));
  el['close-settings']?.replaceChildren(createIcon('back'));
  el['sidebar-icon-slot']?.replaceChildren(createIcon('panel', { className: 'icon-button-icon' }));
  el['folder-icon-slot']?.replaceChildren(createIcon('chevron', { className: 'icon-button-icon' }));
  el['home-input-plus-slot']?.replaceChildren(createIcon('plus'));
}
