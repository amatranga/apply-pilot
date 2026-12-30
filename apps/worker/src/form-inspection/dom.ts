// This function runs inside Chromium. No imports or module state may be used.
// It reads rendered DOM only and never clicks, fills, uploads or navigates.
export function readFormDom() {
  const clean = (v: string | null | undefined, max = 500) =>
    (v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const visible = (e: Element) => {
    if (
      !(e instanceof HTMLElement) ||
      e.closest('[hidden],[aria-hidden="true"],[inert]')
    )
      return false;
    const css = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return (
      css.visibility !== 'hidden' &&
      css.visibility !== 'collapse' &&
      css.display !== 'none' &&
      r.width > 0 &&
      r.height > 0
    );
  };
  const attrs = (e: Element, name: string) => clean(e.getAttribute(name));
  const labelledBy = (e: Element) =>
    clean(
      (e.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
    );
  const semanticLabel = (e: Element) => {
    const native = e as HTMLInputElement;
    return (
      labelledBy(e) ||
      attrs(e, 'aria-label') ||
      clean(
        Array.from(native.labels ?? [])
          .map((l) => l.textContent)
          .join(' ')
      ) ||
      clean(e.closest('label')?.textContent) ||
      attrs(e, 'placeholder')
    );
  };
  const label = (e: Element) =>
    semanticLabel(e) ||
    attrs(e, 'name').replace(/[_-]/g, ' ') ||
    attrs(e, 'id').replace(/[_-]/g, ' ') ||
    'Unlabelled field';
  const groupLabel = (e: Element) => {
    const group = e.closest('fieldset,[role="radiogroup"],[role="group"]');
    return group
      ? labelledBy(group) ||
          attrs(group, 'aria-label') ||
          clean(group.querySelector('legend')?.textContent)
      : '';
  };
  const required = (e: Element) =>
    (e as HTMLInputElement).required ||
    e.getAttribute('aria-required') === 'true' ||
    !!e.closest(
      'fieldset[aria-required="true"],[role="radiogroup"][aria-required="true"]'
    ) ||
    /\*\s*$/.test(label(e));
  const input = Array.from(
    document.querySelectorAll(
      'input,textarea,select,[role="combobox"],[role="listbox"],[role="checkbox"],[role="radio"],[contenteditable="true"]'
    )
  ).filter((e) => {
    // Ignore a duplicated ARIA wrapper around a native input.
    if (
      !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) &&
      e.querySelector('input,textarea,select')
    )
      return false;
    const type = (e as HTMLInputElement).type;
    if (
      e.tagName === 'INPUT' &&
      ['hidden', 'password', 'button', 'submit', 'reset', 'image'].includes(
        type
      )
    )
      return false;
    // Some file inputs are visually hidden but have a visible associated upload label.
    const shownUpload =
      type === 'file' &&
      Array.from((e as HTMLInputElement).labels ?? []).some(visible);
    return (
      (visible(e) || shownUpload) &&
      !(e as HTMLInputElement).disabled &&
      e.getAttribute('aria-disabled') !== 'true' &&
      !(e as HTMLInputElement).readOnly
    );
  });
  const seen = new Set<Element>();
  const fields = [];
  for (
    let ordinal = 0;
    ordinal < input.length && fields.length < 150;
    ordinal++
  ) {
    const e = input[ordinal];
    if (seen.has(e)) continue;
    const i = e as HTMLInputElement;
    const type = e.tagName === 'INPUT' ? i.type : '';
    const fieldName = attrs(e, 'name');
    let kind: string = 'UNSUPPORTED';
    let options: { label: string; value: string }[] = [],
      selected: string[] = [];
    let existing = false,
      optionsTruncated = false;
    let group = [e];
    let text = label(e);
    let accessibleLabel = !!semanticLabel(e);
    if ((type === 'radio' || type === 'checkbox') && fieldName) {
      group = input.filter(
        (other) =>
          other.tagName === 'INPUT' &&
          (other as HTMLInputElement).type === type &&
          attrs(other, 'name') === fieldName &&
          (other as HTMLInputElement).form === i.form
      );
    }
    if (type === 'radio' || (type === 'checkbox' && group.length > 1)) {
      kind = type === 'radio' ? 'RADIO' : 'CHECKBOX_GROUP';
      text = groupLabel(e) || fieldName.replace(/[_-]/g, ' ') || text;
      accessibleLabel = !!groupLabel(e);
      optionsTruncated = group.length > 200;
      options = group.slice(0, 200).map((other) => ({
        label: label(other),
        value: (other as HTMLInputElement).value.slice(0, 500),
      }));
      selected = group
        .slice(0, 200)
        .filter((other) => (other as HTMLInputElement).checked)
        .map((other) => (other as HTMLInputElement).value.slice(0, 500));
      existing = selected.length > 0;
    } else if (type === 'checkbox') {
      kind = 'CHECKBOX';
      existing = i.checked;
      selected = [String(i.checked)];
    } else if (e.tagName === 'SELECT') {
      const select = e as HTMLSelectElement;
      kind = select.multiple ? 'MULTI_SELECT' : 'SELECT';
      const choices = Array.from(select.options).filter(
        (o) =>
          !o.disabled &&
          !o.hidden &&
          !o.closest('optgroup[disabled]') &&
          o.value !== ''
      );
      optionsTruncated = choices.length > 200;
      options = choices.slice(0, 200).map((o) => ({
        label: clean(o.label || o.textContent),
        value: o.value.slice(0, 500),
      }));
      selected = choices
        .slice(0, 200)
        .filter((o) => o.selected)
        .map((o) => o.value.slice(0, 500));
      existing = selected.length > 0;
    } else if (e.tagName === 'TEXTAREA') {
      kind = 'TEXTAREA';
      existing = !!(e as HTMLTextAreaElement).value;
    } else if (e.tagName === 'INPUT') {
      kind =
        (
          {
            text: 'TEXT',
            search: 'TEXT',
            email: 'EMAIL',
            tel: 'PHONE',
            url: 'URL',
            number: 'NUMBER',
            date: 'DATE',
            file: 'FILE',
          } as Record<string, string>
        )[type] ?? 'UNSUPPORTED';
      existing = kind !== 'FILE' && !!i.value;
    }
    // Duplicate option values or overly long values cannot be uniquely mapped.
    if (
      new Set(options.map((o) => o.value)).size !== options.length ||
      options.some((o) => o.value.length === 500)
    )
      optionsTruncated = true;
    for (const member of group) seen.add(member);
    const limit = (e as HTMLInputElement).maxLength;
    // Only presence, never the actual existing value of a free-text input.
    if (
      e.tagName !== 'SELECT' &&
      ['combobox', 'listbox'].includes(e.getAttribute('role') ?? '')
    )
      kind = 'UNSUPPORTED';
    fields.push({
      accessibleLabel,
      label: clean(text) || 'Unlabelled field',
      kind,
      required: group.some(required),
      options,
      selected,
      existing,
      optionsTruncated,
      maxLength:
        Number.isInteger(limit) && limit > 0
          ? Math.min(limit, 1_000_000)
          : null,
      locator: {
        ordinal,
        name: fieldName,
        elementId: attrs(e, 'id'),
        autocomplete: attrs(e, 'autocomplete').slice(0, 200),
      },
    });
  }
  const controls = Array.from(
    document.querySelectorAll(
      'button,input[type="submit"],a[href],[role="button"]'
    )
  )
    .filter(visible)
    .flatMap((e) => {
      const text = clean(
        e.textContent ||
          (e as HTMLInputElement).value ||
          e.getAttribute('aria-label'),
        200
      );
      const isSubmit =
        e.matches('input[type="submit"],button[type="submit"]') ||
        /^(submit|submit application|send application|apply now)$/i.test(text);
      const navigation =
        /^(next|continue|back|previous|apply|apply for this job|apply for this position|start application|apply now)$/i.test(
          text
        );
      return isSubmit || navigation
        ? [
            {
              label: text || 'Submit',
              kind: isSubmit ? 'SUBMIT' : 'NAVIGATION',
            },
          ]
        : [];
    })
    .slice(0, 40);
  const applyLinks = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[href]')
  )
    .filter(visible)
    .filter((e) =>
      /^(apply|apply now|apply for this job|apply for this position|start application|apply for this role)$/i.test(
        clean(e.textContent || e.getAttribute('aria-label'))
      )
    )
    .map((e) => e.href)
    .slice(0, 20);
  const text = (document.body?.innerText ?? '').slice(0, 20000);
  const captcha =
    !!document.querySelector(
      'iframe[src*="captcha"],[class*="captcha"],[id*="captcha"],iframe[src*="challenges.cloudflare"]'
    ) ||
    /verify (?:that )?you are (?:a )?human|complete the security check/i.test(
      text
    );
  const login =
    !!Array.from(document.querySelectorAll('input[type="password"]')).find(
      visible
    ) ||
    (fields.length === 0 &&
      /sign in to apply|log in to apply|create an account to apply/i.test(
        text
      ));
  return {
    fields,
    controls,
    applyLinks,
    captcha,
    login,
    truncated: input.length > 150,
  };
}
