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
  const combo = (e: Element) =>
    e.getAttribute('role') === 'combobox' ||
    e.getAttribute('aria-haspopup') === 'listbox';
  const linkedList = (e: Element) => {
    const ids = (
      (e.getAttribute('aria-controls') ?? '') +
      ' ' +
      (e.getAttribute('aria-owns') ?? '')
    )
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const linked = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => !!el);
    const list =
      linked.find((el) => el.getAttribute('role') === 'listbox') ??
      e.querySelector('[role="listbox"]');
    return list;
  };
  const relatedUpload = (e: Element) => {
    const id = e.id;
    if (Array.from((e as HTMLInputElement).labels ?? []).some(visible))
      return true;
    if (
      id &&
      Array.from(document.querySelectorAll('button,[role="button"]')).some(
        (btn) =>
          visible(btn) &&
          (btn.getAttribute('aria-controls') ?? '').split(/\s+/).includes(id)
      )
    )
      return true;
    // A visible attachment trigger sharing a small, unambiguous upload group.
    // Never infer a file from a generic button alone.
    let parent = e.parentElement;
    for (
      let depth = 0;
      parent && depth < 5 && !['FORM', 'BODY', 'HTML'].includes(parent.tagName);
      depth++, parent = parent.parentElement
    ) {
      if (parent.querySelectorAll('input[type=file]').length !== 1) break;
      if (
        Array.from(
          parent.querySelectorAll('button,[role="button"],label')
        ).some(
          (btn) =>
            visible(btn) &&
            /^(?:attach|upload(?: (?:resume|cv|cover letter|file))?|choose file|browse)$/i.test(
              clean(btn.textContent || btn.getAttribute('aria-label'))
            )
        )
      )
        return true;
    }
    return false;
  };
  const uploadLabel = (e: Element, purpose: string) => {
    // Only an explicit, visible purpose label in a group containing exactly one
    // file control can supply the required marker. Never use a page-wide star.
    let parent = e.parentElement;
    for (
      let depth = 0;
      parent && depth < 5 && !['FORM', 'BODY', 'HTML'].includes(parent.tagName);
      depth++, parent = parent.parentElement
    ) {
      if (parent.querySelectorAll('input[type=file]').length !== 1) break;
      if (
        parent.querySelectorAll(
          'input:not([type=file]):not([type=hidden]),select,[role=combobox]'
        ).length
      )
        break;
      const labels = Array.from(
        parent.querySelectorAll('label,legend,p,span,h2,h3,h4,div')
      )
        .filter(visible)
        .filter((node) => {
          const text = clean(node.textContent);
          return /^(?:resume|résumé|cv|resume\s*[/]\s*cv|resume or cv)$/i.test(
            purpose
          )
            ? /^(?:resume|résumé|cv|resume\s*[/]\s*cv|resume or cv)\s*(?:\*|\(required\))?$/i.test(
                text
              )
            : /^cover letter$/i.test(purpose) &&
                /^cover letter\s*(?:\*|\(required\))?$/i.test(text);
        });
      if (labels.length)
        return {
          required: labels.some(
            (node) =>
              /(?:\*|\(required\))\s*$/i.test(clean(node.textContent)) ||
              node.getAttribute('aria-required') === 'true'
          ),
        };
    }
    return null;
  };
  const input = Array.from(
    document.querySelectorAll(
      'input,textarea,select,[role="combobox"],[aria-haspopup="listbox"],[role="listbox"],[role="checkbox"],[role="radio"],[contenteditable="true"]'
    )
  ).filter((e) => {
    // A popup listbox controlled by a combobox is part of that same field.
    if (
      e.getAttribute('role') === 'listbox' &&
      Array.from(
        document.querySelectorAll('[role="combobox"],[aria-haspopup="listbox"]')
      ).some((combo) => linkedList(combo) === e)
    )
      return false;
    // Ignore a duplicated ARIA wrapper around a native input, except semantic
    // combobox wrappers; inspect the inner input if it already implements the role.

    if (
      !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) &&
      e.querySelector('input,textarea,select') &&
      !(
        e.getAttribute('role') === 'combobox' &&
        !e.querySelector('[role=combobox],select')
      )
    )
      return false;
    if (
      e.getAttribute('role') !== 'combobox' &&
      e.closest('[role=combobox]') &&
      !e.closest('[role=combobox]')?.querySelector('[role=combobox],select')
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
    const shownUpload = type === 'file' && relatedUpload(e);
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
      optionsTruncated = false,
      optionsUnknown = false;
    let group = [e];
    let text = label(e);
    if (e.getAttribute('role') === 'combobox' && !semanticLabel(e)) {
      const inner = e.querySelector('input');
      if (inner && semanticLabel(inner)) text = label(inner);
    }
    let accessibleLabel = !!semanticLabel(e);
    if (
      (!accessibleLabel ||
        /^(?:attach|choose file|upload|browse)$/i.test(text)) &&
      type === 'file'
    ) {
      const machine = (fieldName + ' ' + e.id).toLowerCase();
      if (/\b(?:cover[_ -]?letter)\b/.test(machine.replace(/[[\]]/g, ' '))) {
        text = 'Cover letter';
        accessibleLabel = true;
      } else if (/\b(?:resume|cv)\b/.test(machine.replace(/[[\]]/g, ' '))) {
        text = 'Resume/CV';
        accessibleLabel = true;
      }
    }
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
      optionsTruncated = group.length > 300;
      options = group.slice(0, 300).map((other) => ({
        label: label(other),
        value: (other as HTMLInputElement).value.slice(0, 500),
      }));
      selected = group
        .slice(0, 300)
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
      optionsTruncated = choices.length > 300;
      options = choices.slice(0, 300).map((o) => ({
        label: clean(o.label || o.textContent),
        value: o.value.slice(0, 500),
      }));
      selected = choices
        .slice(0, 300)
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
    const custom =
      e.tagName !== 'SELECT' &&
      (combo(e) || e.getAttribute('role') === 'listbox');
    if (custom) {
      const list = e.getAttribute('role') === 'listbox' ? e : linkedList(e);
      kind =
        list?.getAttribute('aria-multiselectable') === 'true' ||
        e.getAttribute('aria-multiselectable') === 'true' ||
        /mark all that apply|select all that apply/i.test(text)
          ? 'MULTI_SELECT'
          : 'SELECT';
      const all = Array.from(list?.querySelectorAll('[role=option]') ?? []);
      const choices = all.filter(
        (o) =>
          o.getAttribute('aria-disabled') !== 'true' &&
          !!clean(o.getAttribute('aria-label') || o.textContent)
      );
      optionsUnknown =
        !choices.length || list?.getAttribute('aria-busy') === 'true';
      optionsTruncated =
        choices.length > 300 ||
        choices.some(
          (o) => Number(o.getAttribute('aria-setsize')) > all.length
        );
      options = choices.slice(0, 300).map((o) => {
        const optionLabel = clean(
          o.getAttribute('aria-label') || o.textContent
        );
        // Custom options may not expose machine values. The visible label is
        // a locator token for future review/filling, not a submitted payload.
        return {
          label: optionLabel,
          value: clean(
            o.getAttribute('data-value') ||
              o.getAttribute('value') ||
              optionLabel
          ),
        };
      });
      selected = choices
        .slice(0, 300)
        .flatMap((o, i) =>
          o.getAttribute('aria-selected') === 'true' ? [options[i].value] : []
        );
      existing =
        selected.length > 0 ||
        (!!(e as HTMLInputElement).value &&
          (e as HTMLInputElement).value !== attrs(e, 'placeholder'));
    }
    // Infer phone-country purpose only from a calling-code label, options, or
    // a tightly grouped phone input. A generic Country field is not residence.
    let phoneCountry =
      /(?:phone|telephone|dial(?:l)?ing|calling)[ _-]*(?:country|code)/i.test(
        text + ' ' + fieldName + ' ' + e.id
      );
    if (
      /^country\s*\*?$/i.test(text) &&
      (kind === 'SELECT' || kind === 'MULTI_SELECT')
    ) {
      phoneCountry ||= options.some((o) => /\+\d{1,4}\b/.test(o.label));
      let parent = e.parentElement;
      for (
        let depth = 0;
        !phoneCountry &&
        parent &&
        depth < 3 &&
        !['FORM', 'BODY', 'HTML'].includes(parent.tagName);
        depth++, parent = parent.parentElement
      ) {
        const tel = parent.querySelectorAll(
          'input[type=tel],input[autocomplete=tel]'
        );
        if (
          tel.length === 1 &&
          parent.querySelectorAll(
            'input:not([type=hidden]),select,[role=combobox]'
          ).length <= 4
        )
          phoneCountry = true;
      }
    }
    // A recognized demographic section also marks ambiguous short labels.
    const section = e.closest('fieldset,section,[role=group]');
    const sectionLabel =
      section && clean(section.querySelector('legend,h2,h3,h4')?.textContent);
    const nearestHeading = Array.from(
      document.querySelectorAll('h1,h2,h3,h4,legend')
    )
      .filter(
        (h) =>
          !!(h.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)
      )
      .at(-1);
    const manualOnly = [sectionLabel, clean(nearestHeading?.textContent)].some(
      (label) => !!label && /demographics?|self.identification/i.test(label)
    );
    // Duplicate option values or overly long values cannot be uniquely mapped.
    if (
      new Set(options.map((o) => o.value)).size !== options.length ||
      options.some((o) => o.value.length === 500)
    )
      optionsTruncated = true;
    for (const member of group) seen.add(member);
    const limit = (e as HTMLInputElement).maxLength;
    // Only presence, never the actual existing value of a free-text input.
    fields.push({
      accessibleLabel,
      label: clean(text).replace(/\s*\*+\s*$/, '') || 'Unlabelled field',
      kind,
      required:
        group.some(required) ||
        /\*\s*$/.test(text) ||
        (type === 'file' &&
          !!uploadLabel(e, text.replace(/\s*\*+\s*$/, ''))?.required),
      options,
      selected,
      existing,
      optionsTruncated,
      optionsUnknown,
      custom,
      phoneCountry,
      manualOnly,
      maxLength:
        Number.isInteger(limit) && limit > 0
          ? Math.min(limit, 1_000_000)
          : null,
      locator: {
        ordinal,
        name: fieldName,
        elementId: attrs(e, 'id'),
        autocomplete: attrs(e, 'autocomplete').slice(0, 300),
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
