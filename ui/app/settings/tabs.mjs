// PIXIE ui/app/settings/tabs: the Settings tab strip: one button per section, its aria wiring, and the arrow-key roving focus.
// Extracted from settings-render.mjs. It rebuilds only when the section
// list or the active tab changed, so typing elsewhere never re-creates it.
export function renderSettingsTabs({ el, S, ctx, sections, createIcon, signature }) {
  if (signature !== S.settingsTabsSignature
    || el['settings-list'].childElementCount !== sections.length) {
    S.settingsTabsSignature = signature;
    el['settings-list'].replaceChildren(...sections.map((section) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'settings-tab';
    button.id = `settings-tab-${section.id}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(section.id === S.activeSection));
    button.setAttribute('aria-controls', `settings-panel-${section.id}`);
    button.tabIndex = section.id === S.activeSection ? 0 : -1;
    const heading = document.createElement('span');
    heading.className = 'settings-tab-heading';
    heading.append(createIcon(section.icon, { className: 'settings-tab-icon' }));
    const title = document.createElement('strong');
    title.textContent = section.title;
    heading.append(title);
    button.append(heading);
    button.addEventListener('click', () => {
      S.activeSection = section.id;
      ctx.persistSoon();
      ctx.renderViewChrome();
      ctx.maybeRefreshDevices();
      ctx.maybeRefreshTags();
    });
    button.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = sections.findIndex((item) => item.id === section.id);
      const next = event.key === 'Home' ? 0
        : event.key === 'End' ? sections.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + sections.length) % sections.length;
      S.activeSection = sections[next].id;
      ctx.persistSoon();
      ctx.renderViewChrome();
      document.querySelector(`#settings-tab-${S.activeSection}`)?.focus();
    });
      return button;
    }));
  }
}
