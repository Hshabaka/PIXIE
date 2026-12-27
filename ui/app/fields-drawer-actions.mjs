// PIXIE ui/app/fields-drawer-actions: the Fields card on a page.
// Installed by ui/app.mjs with the shared ctx and S. The card reads
// the focused page's assigned tags and writes one value at a time; a
// write is an ordinary local page edit followed by the same save the
// title and text use, so there is no second sync path.
import { pageFieldGroupsFor, withFieldValue } from '../../features/pages/field-values.mjs';
import { renderFieldsDrawer } from '../page/fields-drawer.mjs';

export function installFieldsDrawer(ctx) {
  const { el, session } = ctx;
  const S = ctx.state;
function focusedPage() {
    return S.focusedPageId ? session.getLocal(S.focusedPageId) ?? null : null;
  }
function render() {
    const page = focusedPage();
    const groups = pageFieldGroupsFor(page, session.listTags());
    if (!page) S.fieldsOpen = false;
    el['open-fields'].hidden = !page || !groups.length;
    el['open-fields'].setAttribute('aria-expanded', String(Boolean(S.fieldsOpen && page)));
    el['fields-drawer'].hidden = !S.fieldsOpen || !page;
    if (!page) { el['fields-drawer-body'].replaceChildren(); return; }
    renderFieldsDrawer(el['fields-drawer-body'], { groups, onValue: writeValue });
  }
function writeValue(group, field, value) {
    const page = focusedPage();
    if (!page) return;
    let next;
    try {
      next = withFieldValue(page, session.listTags(), {
        tagId: group.tagId, fieldId: field.id, value,
      });
    } catch (error) {
      el['fields-status'].textContent = error?.message ?? 'This value could not be saved.';
      return;
    }
    el['fields-status'].textContent = '';
    session.setLocal(next);
    ctx.scheduleSave();
    ctx.render();
  }
function open() {
    S.fieldsOpen = true;
    render();
    ctx.render();
    el['close-fields'].focus();
  }
function close() {
    S.fieldsOpen = false;
    render();
    ctx.render();
    el['open-fields'].focus();
  }
  el['open-fields'].addEventListener('click', open);
  el['close-fields'].addEventListener('click', close);
  Object.assign(ctx, { renderFieldsDrawer: render, openFieldsDrawer: open, closeFieldsDrawer: close });
}
